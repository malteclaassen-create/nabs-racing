import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, Check } from "lucide-react";
import { api } from "../api/client.js";
import { useApi } from "../hooks/useApi.js";
import { useAuth } from "../hooks/useAuth.js";
import { useSpecificTitle } from "../utils/pageTitle.js";
import { CardBar, DriverAvatar, ErrorBox, PageHeader, Skeleton } from "../components/ui.jsx";
import SlidingTabs from "../components/SlidingTabs.jsx";
import { DrawGame, LightsGame, TodayBest } from "./GamesSkill.jsx";
import { COVERS } from "./GamesCovers.jsx";
import BillionGame from "./GamesBillion.jsx";
import ChessGame from "./GamesChess.jsx";
import EndlessGame from "./GamesEndless.jsx";
import DuelGame from "./GamesDuel.jsx";
import { duelNote } from "./duelPage.mjs";
import RoadGame from "./GamesRoad.jsx";
import RoadTogether, { useParties } from "./GamesRoadTogether.jsx";
import LiveGame, { OpenLobbies } from "./GamesLive.jsx";
import { useFold } from "./GamesBoard.jsx";
import GamesTabs from "./GamesTabs.jsx";
import { GuessGame, SignIn } from "./GamesGuess.jsx";
import { timeLeft, withDeadline } from "./gamesPage.mjs";

// ---------------------------------------------------------------------------
// /games: two puzzles, two games of skill (GamesSkill.jsx) and a quiz
// (GamesBillion.jsx) a day, and chess (GamesChess.jsx), the same
// for everybody, and a table for the week. The page itself is one card per
// game, /games?play=lights is the game and
// &view=endless its endless mode (GamesEndless.jsx). Road to F1 (GamesRoad.jsx)
// is a career to play whenever, not a daily game.
//
// The answer is not in this page. A guess goes to the server and the
// comparison comes back (backend services/gamesService.js), so the state shown
// here is always the server's: closing the tab and playing on elsewhere works.
// ---------------------------------------------------------------------------

// How a game's points come about (backend lib/games.js, skillGames.js, billion.js).
const GUESS_POINTS = "Right at the first guess is 10 points, then 8, 6, 5, 4, 3, 2 and 1.";
const GAMES = {
  driver: {
    title: "Guess the Driver",
    summary: "Work out which NABS driver it is. Team, country, rating, starts and wins tell you how close you are.",
    how: "A NABS driver from the last year. Every guess shows how close you are.",
    placeholder: "Type a driver's name",
    columns: [
      { key: "team", label: "Team" },
      { key: "country", label: "Country" },
      { key: "rating", label: "Rating" },
      { key: "starts", label: "Starts" },
      { key: "wins", label: "Wins" },
    ],
    points: GUESS_POINTS,
    legend: "Rating is the big number on the F1 Friday driver card. Yellow means close: a team they used to drive for, a rating within 3, starts within 5 or wins within 2. The arrow points to the answer.",
  },
  track: {
    title: "Guess the Track",
    summary: "You only see a piece of the lap. Every wrong guess draws a bit more of it.",
    how: "A circuit NABS has raced on. The lap begins at the start line and follows the arrow, and every wrong guess draws more of it.",
    howNoStart: "A circuit NABS has raced on. You see one piece of it, and every wrong guess draws more. Where the lap starts is not marked on this one.",
    placeholder: "Type a circuit or a country",
    columns: [
      { key: "country", label: "Country" },
      { key: "continent", label: "Continent" },
      { key: "races", label: "NABS races" },
    ],
    points: GUESS_POINTS,
    legend: "NABS races is how often the league has been there. Yellow means one off, and the arrow points to the answer.",
  },
  lights: { title: "Lights Out", summary: "Five red lights, five starts. How fast are you when they go out?", Skill: LightsGame, unit: " ms", points: "Your best start counts. Under 200 ms is 10 points, under 240 ms is 6, under 310 ms is 3." },
  draw: { title: "Draw the Track", summary: "Draw a circuit from memory and see how much of it you got right.", Skill: DrawGame, unit: "%", points: "The closer your lap, the more points: 85% or better is 10, 65% is 6, 35% is 3." },
  billion: { title: "One in a Nabsillion", summary: "Seven questions with many right answers. The rarer yours is, the deeper you dive.", Skill: BillionGame, unit: "", points: "Every 70 in the game is a point here, so a perfect 700 is 10." },
  chess: { title: "Chess", summary: "A new puzzle every day, and games against other members: over days or live with a clock.", Skill: ChessGame, unit: "", points: "The daily puzzle without a wrong move is 10 points, with one 6, with two 3. Games against members are only for the chess table." },
};

export default function Games() {
  useSpecificTitle("Daily games · NABS Racing League");
  const { user, isLoggedIn } = useAuth();
  const who = user?.discordId || null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const today = useApi(useCallback(async () => {
    const d = await api.gamesToday();
    return { ...d, games: { ...d.games, billion: withDeadline(d.games.billion) } };
  }, [who]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const board = useApi(useCallback(() => api.gamesLeaderboard(), [who]));
  const [params] = useSearchParams();
  const wanted = params.get("play") || "";
  const game = wanted === "road" || Object.hasOwn(GAMES, wanted) ? wanted : null;
  const endless = !!game && params.get("view") === "endless";
  const duel = game === "billion" && (params.get("view") === "duel" || params.has("duel"));
  const live = (game === "lights" || game === "draw") && params.get("view") === "live";
  const pack = params.get("pack") || undefined;
  const from = useRef(game);
  useEffect(() => {
    if (from.current !== game) window.scrollTo(0, 0);
    from.current = game;
  }, [game]);
  // Games as the last guess left them, on top of what the page loaded with.
  const [played, setPlayed] = useState({});
  useEffect(() => setPlayed({}), [today.data]);

  const data = today.data;
  const stateOf = (g) => played[g] || data?.games[g];
  const state = data && game && stateOf(game);

  const onGuess = async (id) => {
    const next = await api.gameGuess(game, data.day, id);
    setPlayed((p) => ({ ...p, [game]: next }));
    if (next.done) board.reload();
  };
  // Every start and every drawing counts at once. One in a Nabsillion says itself
  // when the table may be read again: not while its car is still on the way down.
  const onSkill = (next) => {
    setPlayed((p) => ({ ...p, [game]: next }));
    if (game !== "billion" && (game !== "chess" || next.done)) board.reload();
  };

  return (
    <div className="content-in">
      {game ? (
        <div className="mb-5 flex items-center justify-between gap-4">
          <Link to="/games" className="btn-secondary gap-2 border border-border">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            All games
          </Link>
          {data && game !== "road" && <NextPuzzle at={data.nextAt} onDue={today.reload} small />}
        </div>
      ) : (
        <PageHeader
          eyebrow="Daily games"
          title="Games"
          subtitle="Six games, new every day and the same for everybody, each worth up to 10 points. And a whole career to play whenever you like."
          right={data && <NextPuzzle at={data.nextAt} onDue={today.reload} />}
        />
      )}
      {!game && <OpenLobbies />}
      {game === "road" ? (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
          {params.get("view") === "together" ? <RoadTogether key={`${who}-${params.get("room")}`} code={params.get("room")} canPlay={isLoggedIn} /> : <RoadGame key={who} canPlay={isLoggedIn} />}
        </div>
      ) : live ? (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <LiveGame key={`${game}-${who}-${params.get("room")}`} game={game} code={params.get("room")} tracks={data?.tracks} canPlay={isLoggedIn} />
        </div>
      ) : today.error && !data ? (
        <ErrorBox message={today.error} onRetry={today.reload} />
      ) : !game ? (
        // The career and the table go below the six cards, over the whole width.
        <div className="cascade grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Object.keys(GAMES).map((key, i) => (
            <CoverCard key={key} game={key} state={stateOf(key)} waiting={key === "chess" ? data?.chessWaiting : 0} note={key === "billion" ? duelNote(data?.duels) : null} i={i} />
          ))}
          <RoadCard i={Object.keys(GAMES).length} />
          <Leaderboard board={board} i={Object.keys(GAMES).length + 1} />
        </div>
      ) : duel && data ? (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <DuelGame key={who} id={params.get("duel")} data={data} canPlay={isLoggedIn} />
        </div>
      ) : endless && data ? (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <EndlessGame pack={pack} key={`${game}-${who}`} game={game} title={GAMES[game].title} guess={GAMES[game].columns && GAMES[game]} data={data} canPlay={isLoggedIn} />
        </div>
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="min-w-0">
            {!data ? (
              <Skeleton className="h-96 w-full rounded-xl" />
            ) : state && GAMES[game].Skill ? (
              <SkillCard key={`${data.day}-${game}`} game={game} state={state} data={data} canPlay={isLoggedIn} onState={onSkill} onScored={board.reload} best={board.data?.today?.[game]} />
            ) : state ? (
              <GameCard key={`${data.day}-${game}`} game={game} state={state} data={data} canPlay={isLoggedIn} onGuess={onGuess} />
            ) : (
              <div className="card px-5 py-8 text-sm text-light">There is nothing to play here today.</div>
            )}
          </div>
          <Leaderboard board={board} game={game} />
        </div>
      )}
    </div>
  );
}

// One game on the overview, built like a card on /news.
function CoverCard({ game, state, waiting, note, i }) {
  const { title, summary } = GAMES[game];
  const Cover = COVERS[game];
  const begun = !!(state?.guesses?.length || state?.attempts?.length || state?.rounds?.length || state?.current || state?.tried);
  return (
    <Link
      to={`/games?play=${game}`}
      className="cover-card card group flex flex-col overflow-hidden transition hover:-translate-y-0.5 hover:border-brand/50"
      style={{ "--i": i }}
    >
      <div className="relative aspect-[16/9] overflow-hidden bg-surface2">
        <div className="h-full w-full transition duration-300 group-hover:scale-[1.03]">
          <Cover />
        </div>
      </div>
      <div className="flex flex-1 flex-col p-4">
        <h2 className="font-display text-lg font-extrabold leading-tight tracking-tight text-dark">{title}</h2>
        <p className="mt-2 text-sm leading-relaxed text-light">{summary}</p>
        {note && <p className="mt-2 text-xs font-semibold text-accent">{note}</p>}
        <div className="mt-auto flex min-h-[2rem] items-center gap-1.5 pt-3 text-xs font-semibold text-medium">
          {waiting > 0 ? (
            <span className="text-accent">{waiting === 1 ? "A chess game is waiting for you" : `${waiting} chess games are waiting for you`}</span>
          ) : state?.done ? (
            <>
              <Check className="h-3.5 w-3.5 text-ok" strokeWidth={3} aria-hidden="true" />
              Played today, {state.points || 0} {state.points === 1 ? "point" : "points"}
            </>
          ) : (
            state && (begun ? "Started, not finished yet" : "Not played today")
          )}
        </div>
      </div>
    </Link>
  );
}

function RoadCard({ i }) {
  const Cover = COVERS.road;
  // Somebody waiting in a lobby is news for whoever is on this page.
  const { data } = useParties(45_000);
  const open = data?.lobbies[0];
  return (
    <Link
      to={open || data?.mine ? "/games?play=road&view=together" : "/games?play=road"}
      className="cover-card card group flex flex-col overflow-hidden transition hover:-translate-y-0.5 hover:border-brand/50 sm:col-span-2 sm:flex-row lg:col-span-3"
      style={{ "--i": i }}
    >
      <div className="relative aspect-[16/9] overflow-hidden bg-surface2 sm:w-1/2 sm:shrink-0 lg:w-[calc((100%-2rem)/3)]">
        <div className="h-full w-full transition duration-300 group-hover:scale-[1.03]">
          <Cover />
        </div>
      </div>
      <div className="flex flex-1 flex-col justify-center p-4 sm:p-6">
        <h2 className="font-display text-lg font-extrabold leading-tight tracking-tight text-dark sm:text-xl">Road to F1</h2>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-light">
          A whole career, from your first kart to Formula 1. Pick your teams, make the hard decisions and try to beat seven world titles. Alone, or together with up to three others.
        </p>
        {data?.mine ? (
          <p className="mt-3 text-xs font-semibold text-accent">{data.mine.running ? "Your race with the others is still on" : "Your lobby is open"}</p>
        ) : open ? (
          <p className="mt-3 text-xs font-semibold text-accent">{open.players[0].name} has a lobby open and is looking for drivers</p>
        ) : (
          <p className="mt-3 text-xs font-semibold text-medium">Play as many careers as you like</p>
        )}
      </div>
    </Link>
  );
}

// The countdown to the next day's games. When it runs out the page fetches
// them itself.
function NextPuzzle({ at, onDue, small }) {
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
    <div className={`shrink-0 ${small ? "text-right" : "sm:text-right"}`}>
      <div className={`font-mono ${small ? "text-base" : "text-2xl"} font-bold tabular-nums text-dark`}>{timeLeft(Date.parse(at) - now)}</div>
      <div className="text-xs text-light">until the next games</div>
    </div>
  );
}

function GameCard({ game, state, data, canPlay, onGuess }) {
  const g = GAMES[game];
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
        <GamesTabs game={game} value="today" />
        <GuessGame game={game} g={g} state={state} data={data} day={data.day} canPlay={canPlay} onGuess={onGuess} after={!canPlay && <SignIn />} />
      </div>
    </section>
  );
}

function SkillCard({ game, state, data, canPlay, onState, onScored, best }) {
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
        {/* Chess has its own, with the games between members. */}
        {game !== "chess" && <GamesTabs game={game} value="today" />}
        <Skill state={state} day={data.day} data={data} canPlay={canPlay} onState={onState} onScored={onScored} />
        {!canPlay && <SignIn />}
        <TodayBest rows={best} unit={unit} />
      </div>
    </section>
  );
}

function Leaderboard({ board, game, i = 0 }) {
  const [view, setView] = useState("week");
  const rows = board.data?.[view];
  const streak = board.data?.streak || 0;
  // The top of the table, and your own line when you are further down. Shorter
  // on the overview, where it is as tall as the cards beside it.
  const show = game ? 10 : 4;
  const { shown: top, all, more } = useFold(rows, show);
  const mine = !all && rows?.slice(show).find((r) => r.me);
  return (
    <section className={`card flex flex-col ${game ? "" : "sm:col-span-2 lg:col-span-3"}`} style={{ "--i": i }}>
      <CardBar title="Leaderboard" />
      <div className="px-5 pt-4 sm:px-6">
        <SlidingTabs
          value={view}
          onChange={setView}
          btnClassName="px-2.5 py-1 text-xs"
          items={[
            { key: "week", label: "This week" },
            { key: "allTime", label: "All time" },
          ]}
        />
      </div>
      {!board.data ? (
        <div className="p-5">{board.error ? <p className="text-sm text-light">{board.error}</p> : <Skeleton className="h-40 w-full" />}</div>
      ) : (
        <>
          {top.length === 0 ? (
            <p className="px-5 py-5 text-sm text-light sm:px-6">Nobody has played {view === "week" ? "this week " : ""}yet. The first spot is free.</p>
          ) : (
            <ol className="mt-3 divide-y divide-border">
              {top.map((r, i) => (
                <BoardRow key={i} row={r} />
              ))}
              {mine && <BoardRow row={mine} />}
            </ol>
          )}
          {more}
          <div className="mt-auto space-y-2 border-t border-border px-5 py-4 text-xs leading-relaxed text-light sm:px-6">
            {streak > 0 && <p className="font-bold text-dark">You have played {streak} {streak === 1 ? "day" : "days"} in a row.</p>}
            {game && (
              <p>
                <span className="font-bold text-dark">{GAMES[game].title}: </span>
                {GAMES[game].points}
              </p>
            )}
            <p>
              All six games add up, so 60 points a day is the most.{" "}
              {view === "week" ? "This week starts again from zero every Monday." : "All time counts every day ever played."}
            </p>
          </div>
        </>
      )}
    </section>
  );
}

function BoardRow({ row }) {
  return (
    <li className={`flex items-center gap-3 px-5 py-2.5 sm:px-6 ${row.me ? "bg-brand/10" : ""}`}>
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
