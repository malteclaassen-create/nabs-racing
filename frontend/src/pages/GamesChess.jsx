import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Check, Clock, ExternalLink, Flag, Handshake, X } from "lucide-react";
import { api } from "../api/client.js";
import { useApi } from "../hooks/useApi.js";
import { DriverAvatar, Notice, Skeleton } from "../components/ui.jsx";
import SlidingTabs from "../components/SlidingTabs.jsx";
import ChessBoard from "../components/ChessBoard.jsx";
import { CopyButton, gamesUrl } from "./GamesSkill.jsx";
import { chessText } from "./gamesPage.mjs";
import { afterMove, clockText, endText, leftNow, longText, moveRows } from "./chessPage.mjs";

// ---------------------------------------------------------------------------
// Chess on /games: the puzzle of the day, and games against other members.
//   ?play=chess            the puzzle
//   ?play=chess&view=1v1   challenges and games
//   ?play=chess&match=<id> one game
// The state is always the server's (backend services/chessService.js); a move
// is only shown a moment before it has answered.
// ---------------------------------------------------------------------------

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const matchLink = (id) => `/games?play=chess&match=${id}`;
const nameOf = (p) => (p?.me ? "You" : p?.name || "Member");

export default function ChessGame({ state, day, canPlay, onState }) {
  const [params, setParams] = useSearchParams();
  const match = params.get("match");
  const view = match || params.get("view") === "1v1" ? "1v1" : "puzzle";
  return (
    <>
      <SlidingTabs
        value={view}
        onChange={(v) => setParams(v === "1v1" ? { play: "chess", view: v } : { play: "chess" })}
        items={[
          { key: "puzzle", label: "Daily puzzle" },
          { key: "1v1", label: "1 v 1" },
        ]}
      />
      {match ? <Match key={match} id={match} canPlay={canPlay} /> : view === "1v1" ? <Lobby canPlay={canPlay} /> : <Puzzle state={state} day={day} canPlay={canPlay} onState={onState} />}
    </>
  );
}

// --- the puzzle ---------------------------------------------------------------

function Puzzle({ state, day, canPlay, onState }) {
  const [shown, setShown] = useState(null); // a position on the way to the next state
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => (alive.current = false);
  }, []);
  const side = state.side === "white" ? "White" : "Black";

  const onMove = async (m) => {
    setBusy(true);
    setNote(null);
    const own = afterMove(state.fen, m);
    setShown(own);
    try {
      const [next] = await Promise.all([api.chessPuzzleMove(day, m), wait(650)]);
      if (!alive.current) return;
      const missed = next.wrong.length > state.wrong.length;
      if (missed) setNote({ bad: true, text: next.done ? null : `${own.san} is not it. ${next.left} ${next.left === 1 ? "try" : "tries"} left.` });
      else if (!next.done) setNote({ text: `${own.san} is right. Keep going.` });
      onState(next);
    } catch (e) {
      if (alive.current) setNote({ bad: true, text: e.message });
    } finally {
      if (alive.current) {
        setShown(null);
        setBusy(false);
      }
    }
  };

  return (
    <>
      {!state.done && (
        <p className="text-sm text-medium">
          <span className="font-bold text-dark">{side} to move.</span>{" "}
          {state.mate ? `Find the checkmate in ${state.toFind}.` : `Find the best ${state.toFind} moves in a row.`} Three wrong moves and it is over.
        </p>
      )}
      <ChessBoard fen={shown?.fen || state.fen} last={shown?.last || state.last} side={state.side} canMove={canPlay && !busy && !state.done} onMove={onMove} label="Today's chess puzzle" />
      {!state.done && (
        <div className="flex min-h-[1.5rem] items-center justify-between gap-4 text-sm">
          <span role="status" className={note?.bad ? "font-bold text-bad" : "font-bold text-ok"}>{note?.text}</span>
          <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-light">Move {Math.min(state.found + 1, state.toFind)} of {state.toFind}</span>
        </div>
      )}
      {state.done && (
        <div className="flex flex-col gap-4 rounded-xl bg-surface2 p-4 sm:flex-row sm:items-center sm:p-5" role="status">
          <div className="min-w-0 flex-1">
            <div className="font-display text-2xl font-extrabold uppercase tracking-tight text-dark">{state.solved ? "Solved" : "Not this time"}</div>
            <div className="text-sm text-medium">
              {state.solved
                ? `${state.wrong.length ? `${state.wrong.length} wrong ${state.wrong.length === 1 ? "move" : "moves"} on the way` : "Without a wrong move"}, ${state.points} points.`
                : "Three wrong moves."}
            </div>
            <div className="mt-1 text-sm text-medium">
              The solution: <span className="font-mono font-bold text-dark">{state.solution.join(" ")}</span>
            </div>
            <a href={`https://lichess.org/training/${state.id}`} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-light hover:underline">
              Puzzle from Lichess, rated {state.rating}
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </div>
          <CopyButton label="Copy result" onCopy={() => navigator.clipboard.writeText(chessText({ state, day, url: gamesUrl() }))} />
        </div>
      )}
    </>
  );
}

// --- challenges and games --------------------------------------------------------

function Lobby({ canPlay }) {
  const lobby = useApi(useCallback(() => api.chessLobby(), []));
  const { reload } = lobby;
  useEffect(() => {
    const t = setInterval(() => !document.hidden && reload(), 10_000);
    return () => clearInterval(t);
  }, [reload]);
  const [error, setError] = useState(null);
  const navigate = useNavigate();
  const act = async (fn, open) => {
    setError(null);
    try {
      const m = await fn();
      if (open) navigate(matchLink(m.id));
      else reload();
    } catch (e) {
      setError(e.message);
      reload();
    }
  };
  const d = lobby.data;
  if (!d) return lobby.error ? <Notice kind="error">{lobby.error}</Notice> : <Skeleton className="h-64 w-full rounded-xl" />;
  const answer = (g) => (
    <>
      <button type="button" className="btn-primary px-3 py-1.5 text-xs" onClick={() => act(() => api.chessAccept(g.id), true)}>Accept</button>
      {g.to?.me && <button type="button" className="btn-secondary border border-border px-3 py-1.5 text-xs" onClick={() => act(() => api.chessDecline(g.id))}>Decline</button>}
    </>
  );
  return (
    <div className="space-y-6">
      <p className="text-sm text-medium">
        Play a game over days, one move whenever you have time, or live with a chess clock. These games are for the table below, they give no points on the leaderboard.
      </p>
      {error && <Notice kind="error">{error}</Notice>}
      <List title="You have been challenged" rows={d.toMe} render={(g) => <Row key={g.id} person={g.by} detail={g.clock.label}>{answer(g)}</Row>} />
      <List
        title="Your games"
        rows={d.playing}
        render={(g) => {
          const rival = g.mySide === "white" ? g.black : g.white;
          return (
            <Row key={g.id} person={rival} detail={`${g.myTurn ? "Your move" : "Their move"} · ${g.clock.live ? g.clock.label : `${longText(g.leftMs)} left`}`} strong={g.myTurn}>
              <Link to={matchLink(g.id)} className={`${g.myTurn ? "btn-primary" : "btn-secondary border border-border"} px-3 py-1.5 text-xs`}>{g.myTurn ? "Play" : "Open"}</Link>
            </Row>
          );
        }}
      />
      {canPlay && <Challenge clocks={d.clocks} onSent={(m) => (m.clock.live ? navigate(matchLink(m.id)) : reload())} />}
      <List title="Open to anyone" rows={d.anyone} render={(g) => <Row key={g.id} person={g.by} detail={g.clock.label}>{canPlay && answer(g)}</Row>} />
      <List
        title="Waiting for an answer"
        rows={d.waiting}
        render={(g) => (
          <Row key={g.id} person={g.to || { name: "Anyone" }} detail={g.clock.label}>
            {g.clock.live && <Link to={matchLink(g.id)} className="btn-secondary border border-border px-3 py-1.5 text-xs">Open</Link>}
            <button type="button" className="btn-secondary border border-border px-3 py-1.5 text-xs" onClick={() => act(() => api.chessDecline(g.id))}>Take back</button>
          </Row>
        )}
      />
      <List title="Being played now" rows={d.others} render={(g) => <Versus key={g.id} g={g} detail={g.clock.label} />} />
      <List title={canPlay ? "Your last games" : "Last games"} rows={d.recent} render={(g) => <Versus key={g.id} g={g} detail={endText(g).title} />} />
      {d.table.length > 0 && (
        <div>
          <h3 className="text-sm font-bold text-dark">Most wins</h3>
          <table className="mt-1 w-full text-sm">
            <thead>
              <tr className="text-right text-xs text-light">
                <th className="py-1 text-left font-normal">Player</th>
                <th className="w-12 font-normal">Won</th>
                <th className="w-14 font-normal">Drawn</th>
                <th className="w-12 font-normal">Lost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {d.table.map((r, i) => (
                <tr key={i} className="text-right font-mono tabular-nums text-medium">
                  <td className={`max-w-0 truncate py-2 text-left font-sans ${r.me ? "font-bold text-dark" : ""}`}>{r.name}</td>
                  <td className="font-bold text-dark">{r.won}</td>
                  <td>{r.drawn}</td>
                  <td>{r.lost}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function List({ title, rows, render }) {
  if (!rows.length) return null;
  return (
    <div>
      <h3 className="text-sm font-bold text-dark">{title}</h3>
      <ul className="mt-1 divide-y divide-border">{rows.map(render)}</ul>
    </div>
  );
}

function Row({ person, detail, strong, children }) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <DriverAvatar name={person?.name || "Member"} photoUrl={person?.photoUrl} color="#4251a8" size={32} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-bold text-dark">{person?.name || "Member"}</span>
        <span className={`block truncate text-xs ${strong ? "font-bold text-accent" : "text-light"}`}>{detail}</span>
      </span>
      <span className="flex shrink-0 gap-2">{children}</span>
    </li>
  );
}

function Versus({ g, detail }) {
  return (
    <li>
      <Link to={matchLink(g.id)} className="flex items-center justify-between gap-3 py-2.5 text-sm hover:underline">
        <span className="min-w-0 truncate font-bold text-dark">{nameOf(g.white)} v {nameOf(g.black)}</span>
        <span className="shrink-0 text-xs text-light">{detail}</span>
      </Link>
    </li>
  );
}

function Challenge({ clocks, onSent }) {
  const people = useApi(useCallback(() => api.chessOpponents(), []));
  const [to, setTo] = useState("");
  const [clock, setClock] = useState("d1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [sent, setSent] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSent(null);
    try {
      const m = await api.chessChallenge(to || null, clock);
      setSent(to ? `Sent. ${m.to?.name} gets a note in the bell.` : "It is open to anyone now.");
      setTo("");
      onSent(m);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const choices = (live) =>
    clocks.filter((c) => c.live === live).map((c) => (
      <label key={c.key} className={`cursor-pointer rounded-lg border px-3 py-2 text-xs font-bold transition focus-within:ring-2 focus-within:ring-brand ${clock === c.key ? "border-brand bg-brand/15 text-dark" : "border-border text-medium hover:border-brand/50"}`}>
        <input type="radio" name="clock" value={c.key} checked={clock === c.key} onChange={() => setClock(c.key)} className="sr-only" />
        {c.label}
      </label>
    ));
  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl bg-surface2 p-4 sm:p-5">
      <h3 className="font-display text-lg font-extrabold tracking-tight text-dark">New game</h3>
      <label className="block text-sm">
        <span className="mb-1 block text-light">Against</span>
        <select value={to} onChange={(e) => setTo(e.target.value)} className="input w-full">
          <option value="">Anyone who wants to play</option>
          {(people.data || []).map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </label>
      <fieldset className="text-sm">
        <legend className="mb-1 text-light">Whenever you have time</legend>
        <div className="flex flex-wrap gap-2">{choices(false)}</div>
      </fieldset>
      <fieldset className="text-sm">
        <legend className="mb-1 text-light">Live, both online with a clock</legend>
        <div className="flex flex-wrap gap-2">{choices(true)}</div>
      </fieldset>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy} className="btn-primary">{to ? "Send challenge" : "Offer a game"}</button>
        {sent && (
          <span role="status" className="inline-flex items-center gap-1 text-sm text-medium">
            <Check className="h-4 w-4 text-ok" strokeWidth={3} aria-hidden="true" />
            {sent}
          </span>
        )}
      </div>
    </form>
  );
}

// --- one game -------------------------------------------------------------------------

// Follows the game: every answer waits on the server until something happened.
function useMatch(id) {
  const [match, setMatch] = useState(null); // with `at`, when it came in
  const [error, setError] = useState(null);
  const version = useRef(0);
  const take = useCallback((m) => {
    if (m.v < version.current) return;
    version.current = m.v;
    setMatch({ ...m, at: Date.now() });
    setError(null);
  }, []);
  useEffect(() => {
    const stop = new AbortController();
    let first = true;
    // Behind another tab a game of days can wait: the bell tells.
    const seen = () => new Promise((r) => (document.hidden ? document.addEventListener("visibilitychange", r, { once: true }) : r()));
    (async () => {
      let live = true;
      while (!stop.signal.aborted) {
        if (!live && !first) await seen();
        if (stop.signal.aborted) return;
        const began = Date.now();
        try {
          const m = await api.chessMatch(id, first ? null : version.current, stop.signal);
          if (stop.signal.aborted) return;
          first = false;
          live = m.clock.live;
          take(m);
          if (m.status === "done" || m.status === "gone") return;
          if (Date.now() - began < 400) await wait(400);
        } catch (e) {
          if (stop.signal.aborted) return;
          if (e.status === 404) return setError(e.message);
          if (first) setError(e.message);
          await wait(3000);
        }
      }
    })();
    return () => stop.abort();
  }, [id, take]);
  return { match, error, take };
}

function Match({ id, canPlay }) {
  const { match, error, take } = useMatch(id);
  const [shown, setShown] = useState(null);
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const back = (
    <Link to="/games?play=chess&view=1v1" className="inline-flex items-center gap-1.5 text-sm font-bold text-medium hover:text-dark">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      All chess games
    </Link>
  );
  const act = async (fn) => {
    setBusy(true);
    setProblem(null);
    setSure(false);
    try {
      take(await fn());
    } catch (e) {
      setProblem(e.message);
      api.chessMatch(id).then(take).catch(() => {});
    } finally {
      setShown(null);
      setBusy(false);
    }
  };
  if (!match) {
    return (
      <div className="space-y-4">
        {back}
        {error ? <Notice kind="error">{error}</Notice> : <Skeleton className="aspect-square w-full max-w-[34rem] rounded-xl" />}
      </div>
    );
  }
  if (match.status === "open") {
    return (
      <div className="space-y-4">
        {back}
        <div className="rounded-xl bg-surface2 p-5" role="status">
          <div className="font-display text-xl font-extrabold tracking-tight text-dark">
            {match.mine ? `Waiting for ${match.to ? match.to.name : "somebody"} to accept` : `${nameOf(match.by)} wants to play chess`}
          </div>
          <p className="mt-1 text-sm text-medium">
            {match.clock.label}{match.clock.live ? ", live" : ""}. {match.mine ? "Stay on this page and the game starts by itself." : "Who gets white is drawn when you accept."}
          </p>
          <div className="mt-4 flex gap-2">
            {match.forMe && canPlay && <button type="button" disabled={busy} className="btn-primary" onClick={() => act(() => api.chessAccept(id))}>Accept</button>}
            {(match.mine || (match.forMe && match.to)) && (
              <button type="button" disabled={busy} className="btn-secondary border border-border" onClick={() => act(() => api.chessDecline(id))}>{match.mine ? "Take back" : "Decline"}</button>
            )}
          </div>
        </div>
        {problem && <Notice kind="error">{problem}</Notice>}
      </div>
    );
  }
  if (!match.white) {
    return (
      <div className="space-y-4">
        {back}
        <End match={match} />
      </div>
    );
  }
  const side = match.mySide || "white";
  const other = side === "white" ? "black" : "white";
  const playing = match.status === "active" && !!match.mySide;
  const turn = shown ? other : match.turn;
  const onMove = (m) => {
    setShown(afterMove(match.fen, m));
    act(() => api.chessMove(id, m, match.moves));
  };
  const bar = (s) => <PlayerBar match={match} side={s} on={match.status === "active" && turn === s} frozen={!!shown} />;
  return (
    <div className="space-y-4">
      {back}
      {match.status !== "active" && <End match={match} />}
      <div className="mx-auto max-w-[34rem] space-y-2">
        {bar(other)}
        <ChessBoard fen={shown?.fen || match.fen} last={shown?.last || match.last} side={side} canMove={playing && match.myTurn && !busy} onMove={onMove} label={`${nameOf(match.white)} against ${nameOf(match.black)}`} />
        {bar(side)}
      </div>
      {problem && <Notice kind="error">{problem}</Notice>}
      {playing && (
        <div className="mx-auto max-w-[34rem] space-y-3">
          <p className="text-sm text-medium" role="status">
            {match.myTurn && !shown ? "Your move." : `Waiting for ${match[other]?.name || "the other side"}.`}
            {match.moves < 2 && match.clock.live && " The clocks start once both have moved."}
          </p>
          {match.drawBy === other && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-surface2 p-3 text-sm text-dark">
              <span className="mr-auto font-bold">{match[other]?.name || "Member"} offers a draw.</span>
              <button type="button" disabled={busy} className="btn-primary px-3 py-1.5 text-xs" onClick={() => act(() => api.chessDraw(id, true))}>Accept</button>
              <button type="button" disabled={busy} className="btn-secondary border border-border px-3 py-1.5 text-xs" onClick={() => act(() => api.chessDraw(id, false))}>No</button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {sure ? (
              <>
                <span className="text-sm font-bold text-dark">Give up this game?</span>
                <button type="button" disabled={busy} className="btn-primary px-3 py-1.5 text-xs" onClick={() => act(() => api.chessResign(id))}>Yes, resign</button>
                <button type="button" className="btn-secondary border border-border px-3 py-1.5 text-xs" onClick={() => setSure(false)}>Play on</button>
              </>
            ) : (
              <>
                <button type="button" className="btn-secondary gap-1.5 border border-border px-3 py-1.5 text-xs" onClick={() => setSure(true)}>
                  <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                  Resign
                </button>
                {match.moves >= 2 && match.drawBy !== other && (
                  <button type="button" disabled={busy || match.drawBy === side} className="btn-secondary gap-1.5 border border-border px-3 py-1.5 text-xs" onClick={() => act(() => api.chessDraw(id, true))}>
                    <Handshake className="h-3.5 w-3.5" aria-hidden="true" />
                    {match.drawBy === side ? "Draw offered" : "Offer a draw"}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}
      <Moves sans={match.sans} />
    </div>
  );
}

function End({ match }) {
  const { title, detail } = endText(match);
  return (
    <div className="flex items-center gap-3 rounded-xl bg-surface2 p-4 sm:p-5" role="status">
      {match.status === "gone" && <X className="h-6 w-6 shrink-0 text-light" aria-hidden="true" />}
      <div className="min-w-0">
        <div className="font-display text-2xl font-extrabold uppercase tracking-tight text-dark">{title}</div>
        <div className="text-sm text-medium">{detail}</div>
      </div>
    </div>
  );
}

function PlayerBar({ match, side, on, frozen }) {
  const p = match[side];
  const [now, setNow] = useState(() => Date.now());
  const running = on && match.ticking && !frozen;
  useEffect(() => {
    if (!running) return undefined;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), match.clock.live ? 100 : 30_000);
    return () => clearInterval(t);
  }, [running, match.at, match.clock.live]);
  const left = leftNow(match, side, running ? Math.max(0, now - match.at) : 0);
  return (
    <div className="flex items-center gap-3">
      <DriverAvatar name={p?.name || "Member"} photoUrl={p?.photoUrl} color="#4251a8" size={32} />
      <span className="min-w-0 flex-1 truncate text-sm font-bold text-dark">{p?.name || "Member"}</span>
      {left != null && (
        <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 font-mono font-bold tabular-nums ${match.clock.live ? "text-lg" : "text-xs"} ${on ? (match.clock.live && left < 20_000 ? "bg-bad text-white" : "bg-dark text-card") : "bg-surface2 text-light"}`}>
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          {match.clock.live ? clockText(left) : `${longText(left)} left`}
        </span>
      )}
    </div>
  );
}

function Moves({ sans }) {
  const box = useRef(null);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [sans.length]);
  if (!sans.length) return null;
  return (
    <ol ref={box} aria-label="Moves" className="mx-auto flex max-h-28 max-w-[34rem] flex-wrap gap-x-4 gap-y-1 overflow-y-auto rounded-lg bg-surface2 px-4 py-3 font-mono text-xs text-dark">
      {moveRows(sans).map((r) => (
        <li key={r.n}>
          <span className="text-light">{r.n}.</span> {r.white} {r.black}
        </li>
      ))}
    </ol>
  );
}
