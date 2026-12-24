import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Trophy } from "lucide-react";
import { api } from "../api/client.js";
import { CardBar, DriverAvatar, Notice, Skeleton } from "../components/ui.jsx";
import { CopyButton, gamesUrl } from "./GamesSkill.jsx";
import { SignIn } from "./GamesGuess.jsx";
import GamesTabs from "./GamesTabs.jsx";
import LiveLights from "./GamesLiveLights.jsx";
import LiveDraw from "./GamesLiveDraw.jsx";
import { lineCursor, liveLink, liveText, mergeLive } from "./gamesLive.mjs";
import { ordinal } from "./gamesPage.mjs";

// ---------------------------------------------------------------------------
// The games members play against each other at the same moment (backend
// services/liveGamesService.js): Lights Out live (/games?play=lights&view=live)
// and Draw and guess (?play=draw&view=live). This is what is the same in both:
// the open lobbies, one lobby (&room=ABCDE), the table and the end. The page
// asks once and the server answers when something happens.
// ---------------------------------------------------------------------------

const KINDS = {
  lights: {
    title: "Lights Out live",
    intro: "Two to eight of you get the same start. The lights go out for everybody at the same moment, and the quickest wins the round. Five rounds, about two minutes.",
    Game: LiveLights,
    unit: "Round",
    how: [
      "The quickest press gets 5 points, then 3, 2 and 1.",
      "Press before the lights are out and you get nothing in that round.",
      "The time is taken on your own screen, so a slow connection does not cost you anything.",
      "With the same points, the better best time wins.",
    ],
  },
  draw: {
    title: "Draw and guess",
    intro: "Two to eight of you. One draws a circuit from memory, the others watch the line and guess which one it is. Two of you draw three times each, three or four twice, and everybody once if there are more.",
    Game: LiveDraw,
    unit: "Drawing",
    how: [
      "You choose one of three circuits and have a minute to draw it.",
      "A right guess is worth 10 points at the start and 4 at the end.",
      "Whoever draws gets 3 points for everybody who finds it.",
      "You have five guesses for each drawing. The others see the wrong ones.",
    ],
  },
};
const COLOR = "#4251a8";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// The open lobbies of both games, now and again while the page is looked at.
function useLobbies(every) {
  const [state, setState] = useState({ data: null });
  useEffect(() => {
    let on = true;
    const load = () => api.liveLobbies().then((data) => on && setState({ data }), (e) => on && setState((s) => ({ ...s, error: e.message })));
    load();
    const t = setInterval(() => !document.hidden && load(), every);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [every]);
  return state;
}

// On the overview: somebody is waiting for others to join. Nothing otherwise.
export function OpenLobbies() {
  const { data } = useLobbies(45_000);
  const rows = data ? [...(data.mine ? [{ ...data.mine, mine: true }] : []), ...data.lobbies.slice(0, 3)] : [];
  if (!rows.length) return null;
  return (
    <ul className="card mb-4 divide-y divide-border">
      {rows.map((l) => (
        <li key={l.code} className="flex items-center gap-3 px-4 py-3">
          <span className="min-w-0 flex-1 text-sm text-medium">
            <span className="font-bold text-dark">{KINDS[l.kind].title}: </span>
            {l.mine ? (l.running ? "your game is still on" : "your lobby is open") : `${l.players[0].name} is looking for players`}
          </span>
          <Link className="btn-secondary h-11 shrink-0 border border-border px-5" to={liveLink(l.kind, l.code)}>{l.mine ? "Back" : "Join"}</Link>
        </li>
      ))}
    </ul>
  );
}

export default function LiveGame({ game, code, tracks, canPlay }) {
  return code ? <Room kind={game} code={code.toUpperCase()} tracks={tracks} canPlay={canPlay} /> : <Lobbies kind={game} canPlay={canPlay} />;
}

// --- the lobbies

function Lobbies({ kind, canPlay }) {
  const navigate = useNavigate();
  const { data, error } = useLobbies(15_000);
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(null);
  const lobbies = data?.lobbies.filter((l) => l.kind === kind);
  const begin = async () => {
    setBusy(true);
    setFailed(null);
    try {
      const { code } = await api.liveOpen(kind, open);
      navigate(liveLink(kind, code));
    } catch (e) {
      setFailed(e.message);
      setBusy(false);
    }
  };
  return (
    <>
      <section className="card min-w-0">
        <CardBar title={KINDS[kind].title} />
        <div className="space-y-5 p-4 sm:p-6">
          <GamesTabs game={kind} value="live" />
          <p className="text-sm leading-relaxed text-medium">{KINDS[kind].intro}</p>
          {data?.mine && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand bg-brand/10 p-4">
              <p className="text-sm font-bold text-dark">
                {data.mine.running ? "Your game is still on." : "You are in a lobby."}
                {data.mine.kind !== kind && ` It is ${KINDS[data.mine.kind].title}.`}
              </p>
              <Link className="btn-primary h-11 px-6" to={liveLink(data.mine.kind, data.mine.code)}>{data.mine.running ? "Back to the game" : "Back to the lobby"}</Link>
            </div>
          )}
          {!data ? (
            error ? <Notice kind="error">{error}</Notice> : <Skeleton className="h-32 w-full rounded-xl" />
          ) : (
            <div>
              <h3 className="text-sm font-bold text-dark">Open lobbies</h3>
              {lobbies.length ? (
                <ul className="mt-2 divide-y divide-border rounded-xl border border-border">
                  {lobbies.map((l) => (
                    <li key={l.code} className="flex items-center gap-3 px-4 py-3">
                      <span className="flex shrink-0 -space-x-2">
                        {l.players.slice(0, 3).map((p, i) => <DriverAvatar key={i} name={p.name} photoUrl={p.photoUrl} color={COLOR} size={28} />)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-bold text-dark">{l.players.map((p) => p.name).join(", ")}</span>
                        <span className="block text-xs text-light">{l.players.length} of {l.max} players</span>
                      </span>
                      <Link className="btn-secondary h-11 shrink-0 border border-border px-5" to={liveLink(kind, l.code)}>Join</Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 rounded-xl border border-border px-4 py-5 text-sm text-light">Nobody is waiting right now. Open a lobby, and everybody on the Games page sees it.</p>
              )}
            </div>
          )}
          {!canPlay ? <SignIn /> : data && !data.mine && (
            <div className="space-y-2">
              <label className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm text-medium">
                <input type="checkbox" className="h-5 w-5 shrink-0 accent-primary" checked={open} onChange={(e) => setOpen(e.target.checked)} />
                <span><span className="font-bold text-dark">Show it to everybody.</span> Without this, only people with your link can join.</span>
              </label>
              <button type="button" className="btn-primary h-11 w-full px-6 sm:w-auto" disabled={busy} onClick={begin}>Open a lobby</button>
            </div>
          )}
          {failed && <Notice kind="error">{failed}</Notice>}
        </div>
      </section>
      <HowItWorks kind={kind} />
    </>
  );
}

function HowItWorks({ kind }) {
  return (
    <section className="card">
      <CardBar title="How it works" />
      <ul className="list-disc space-y-2 py-4 pl-9 pr-5 text-sm leading-relaxed text-medium">
        {KINDS[kind].how.map((line) => <li key={line}>{line}</li>)}
        <li>It gives no points on the leaderboard.</li>
      </ul>
    </section>
  );
}

// --- one room

// Follows the room; every answer waits on the server until there is news. The
// room's clock (`offset`) goes by performance.now(), which nobody can set.
function useRoom(code) {
  const [room, setRoom] = useState(null);
  const [gone, setGone] = useState(null);
  useEffect(() => {
    const stop = new AbortController();
    let latest = null;
    (async () => {
      while (!stop.signal.aborted) {
        const began = performance.now();
        try {
          const next = await api.liveRoom(code, latest?.v, lineCursor(latest), stop.signal);
          if (stop.signal.aborted) return;
          latest = mergeLive(latest, next, performance.now());
          setRoom(latest);
          if (latest.phase === "closed") return;
          const took = performance.now() - began;
          if (took < 250) await wait(250 - took);
        } catch (e) {
          if (stop.signal.aborted) return;
          if (e.status === 404) return setGone(e.message);
          await wait(3000);
        }
      }
    })();
    return () => stop.abort();
  }, [code]);
  return { room, gone };
}

function Room({ kind: asked, code, tracks, canPlay }) {
  const navigate = useNavigate();
  const { room, gone } = useRoom(code);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // The link may be from the other game's page.
  const kind = room?.kind || asked;
  const { title, Game, unit } = KINDS[kind];
  const phase = room?.phase;
  useEffect(() => setError(null), [phase]);
  const act = useCallback(async (what, body) => {
    setBusy(true);
    setError(null);
    try {
      await api.liveDo(code, what, body);
      if (what === "leave") navigate(liveLink(kind));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }, [code, kind, navigate]);

  if (gone || !room || phase === "closed" || phase === "lobby") {
    return (
      <>
        <section className="card min-w-0">
          <CardBar title={title} right={!gone && phase === "lobby" && <span className="font-mono text-xs font-bold text-light">Lobby {code}</span>} />
          <div className="space-y-5 p-4 sm:p-6">
            <GamesTabs game={kind} value="live" />
            {gone || phase === "closed" ? (
              <>
                <p className="text-sm text-medium" role="status">{gone || "They have started without you."}</p>
                <Link className="btn-secondary h-11 border border-border" to={liveLink(kind)}>All lobbies</Link>
              </>
            ) : !room ? <Skeleton className="h-64 w-full rounded-xl" /> : <Lobby room={room} busy={busy} canPlay={canPlay} onAct={act} />}
            {error && <Notice kind="error">{error}</Notice>}
          </div>
        </section>
        <HowItWorks kind={kind} />
      </>
    );
  }
  const { game } = room;
  const over = phase === "over";
  return (
    <>
      <div className="min-w-0 space-y-5">
        <section className="card">
          <CardBar title={title} right={!over && <span className="font-mono text-xs font-bold tabular-nums text-light">{unit} {game.n ?? game.turn} of {game.of}</span>} />
          <div className="space-y-5 p-4 sm:p-6">
            {over ? <Result room={room} busy={busy} onAct={act} /> : <Game room={room} code={code} tracks={tracks} busy={busy} onAct={act} />}
            {error && <Notice kind="error">{error}</Notice>}
          </div>
        </section>
        {!over && <LeaveGame busy={busy} onLeave={() => act("leave")} />}
      </div>
      {over ? <HowItWorks kind={kind} /> : <Table room={room} />}
    </>
  );
}

function Lobby({ room, busy, canPlay, onAct }) {
  const { people, min, max } = room;
  const free = max - people.length;
  const short = min - people.length;
  return (
    <>
      <ul className="divide-y divide-border rounded-xl border border-border">
        {people.map((p, i) => (
          <li key={i} className={`flex items-center gap-3 px-4 py-3 ${p.me ? "bg-brand/10" : ""}`}>
            <DriverAvatar name={p.name} photoUrl={p.photoUrl} color={COLOR} size={32} />
            <span className="min-w-0 flex-1 truncate text-sm font-bold text-dark">{p.name}</span>
            {i === 0 && <span className="shrink-0 text-xs font-semibold text-light">Starts the game</span>}
          </li>
        ))}
        {free > 0 && <li className="px-4 py-3 text-sm text-light">{free === 1 ? "One more seat" : `${free} more seats`}</li>}
      </ul>
      {room.joined ? (
        <>
          <p className="text-sm text-medium" role="status">
            {short > 0 ? `Waiting for ${short === 1 ? "one more player" : `${short} more players`}.` : people[0].me ? "Ready when you are." : `Waiting for ${people[0].name} to start.`}
            {room.open ? " Everybody on the Games page can see this lobby." : " Only people with your link can join."}
          </p>
          <div className="flex flex-wrap gap-2">
            {people[0].me && <button type="button" className="btn-primary h-11 w-full px-6 sm:w-auto" disabled={busy || short > 0} onClick={() => onAct("start")}>Start the game</button>}
            <span className="flex [&>button]:h-11"><CopyButton label="Copy invite link" onCopy={() => navigator.clipboard.writeText(`${location.origin}${liveLink(room.kind, room.code)}`)} /></span>
            <button type="button" className="btn-secondary h-11 border border-border" disabled={busy} onClick={() => onAct("leave")}>Leave</button>
          </div>
        </>
      ) : !canPlay ? <SignIn /> : free > 0 ? (
        <button type="button" className="btn-primary h-11 w-full px-6 sm:w-auto" disabled={busy} onClick={() => onAct("join")}>Join</button>
      ) : <p className="text-sm text-medium">This lobby is full.</p>}
    </>
  );
}

// Who has how many points so far.
function Table({ room }) {
  const { people, game } = room;
  const rows = game.points.map((points, i) => ({ points, i, ...people[i] })).sort((a, b) => b.points - a.points);
  return (
    <section className="card">
      <CardBar title="Points" />
      <ol className="divide-y divide-border">
        {rows.map((p) => (
          <li key={p.i} className={`flex items-center gap-3 px-4 py-2.5 sm:px-5 ${p.me ? "bg-brand/10" : ""}`}>
            <DriverAvatar name={p.name} photoUrl={p.photoUrl} color={COLOR} size={28} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold text-dark">{p.name}</span>
              {(p.left || game.drawer === p.i) && <span className="block text-xs text-light">{p.left ? "Left" : "Draws this one"}</span>}
            </span>
            <span className="font-mono text-base font-bold tabular-nums text-dark">{p.points}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function LeaveGame({ busy, onLeave }) {
  const [sure, setSure] = useState(false);
  if (!sure) return <button type="button" className="min-h-[44px] text-xs font-semibold text-light underline-offset-2 hover:text-dark hover:underline" onClick={() => setSure(true)}>Leave the game</button>;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="font-bold text-dark">Leave for good? The others play on.</span>
      <button type="button" className="btn-primary h-11" disabled={busy} onClick={onLeave}>Leave</button>
      <button type="button" className="btn-secondary h-11 border border-border" onClick={() => setSure(false)}>Stay</button>
    </div>
  );
}

function Result({ room, busy, onAct }) {
  const { kind, people, game: { table } } = room;
  const won = table.filter((r) => r.place === 1);
  const head = useRef(null);
  useEffect(() => {
    if (head.current?.getBoundingClientRect().top < 0) head.current.scrollIntoView({ block: "center" });
  }, []);
  return (
    <>
      <div ref={head} className="flex items-center gap-4 rounded-xl bg-[#0b1220] p-5 text-white" role="status">
        <Trophy className="h-10 w-10 shrink-0 text-[#ffd24a]" aria-hidden="true" />
        <div className="min-w-0">
          <h3 className="break-words font-display text-2xl font-extrabold leading-tight tracking-tight">
            {won.length > 1 ? `A draw between ${won.map((r) => (people[r.i].me ? "you" : people[r.i].name)).join(" and ")}` : people[won[0].i].me ? "You won" : `${people[won[0].i].name} won`}
          </h3>
          <p className="mt-1 text-sm text-white/80">{won[0].points} {won[0].points === 1 ? "point" : "points"}</p>
        </div>
      </div>
      <ol className="divide-y divide-border rounded-xl border border-border">
        {table.map((r) => (
          <li key={r.i} className={`flex items-center gap-3 px-4 py-3 ${people[r.i].me ? "bg-brand/10" : ""}`}>
            <span className="w-9 shrink-0 font-display text-lg font-extrabold text-dark">{ordinal(r.place)}</span>
            <DriverAvatar name={people[r.i].name} photoUrl={people[r.i].photoUrl} color={COLOR} size={28} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold text-dark">{people[r.i].name}</span>
              {kind === "lights" && <span className="block text-xs text-light">{r.best == null ? "No time" : `Best ${r.best} ms`}</span>}
            </span>
            <span className="font-mono text-base font-bold tabular-nums text-dark">{r.points}</span>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary h-11 w-full px-6 sm:w-auto" disabled={busy} onClick={() => onAct("again")}>Back to the lobby</button>
        <span className="flex [&>button]:h-11"><CopyButton label="Copy result" onCopy={() => navigator.clipboard.writeText(liveText({ kind, table, people, url: `${gamesUrl()}?play=${kind}&view=live` }))} /></span>
        <button type="button" className="btn-secondary h-11 border border-border" disabled={busy} onClick={() => onAct("leave")}>Leave</button>
      </div>
      <p className="text-xs leading-relaxed text-light">Back to the lobby takes everybody who is still here along for another game.</p>
    </>
  );
}
