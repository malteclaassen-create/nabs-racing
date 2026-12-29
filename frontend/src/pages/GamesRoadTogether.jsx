import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Check, Clock, Trophy } from "lucide-react";
import { api } from "../api/client.js";
import Flag from "../components/Flag.jsx";
import { CardBar, DriverAvatar, Notice, Skeleton } from "../components/ui.jsx";
import { CopyButton, gamesUrl } from "./GamesSkill.jsx";
import { SignIn } from "./GamesGuess.jsx";
import { TeamCar } from "./RoadRace.jsx";
import { TrophyCabinet } from "./RoadTrophies.jsx";
import { useBroadcast } from "./roadBroadcast.jsx";
import { DriverStrip, NewDriver, RoadTabs, STEPS, UNDER_MENU } from "./GamesRoad.jsx";
import { ScoreCard, SkillsCard } from "./RoadTraining.jsx";
import { motionOff } from "../hooks/motion.js";
import { mergeParty, ordinal, partyText } from "./gamesPage.mjs";

// ---------------------------------------------------------------------------
// Road to F1 together (/games?play=road&view=together): the lobbies, and one
// race of two to four members (&room=ABCDE). The steps are the ones of a career
// alone (GamesRoad.jsx); here everybody picks at the same time, and a clock
// runs. The page asks once and the server answers when something happens.
// ---------------------------------------------------------------------------

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// The open lobbies, now and again while the page is looked at.
export function useParties(every) {
  const [state, setState] = useState({ data: null });
  const reload = useCallback(() => api.roadParties().then((data) => setState({ data }), (e) => setState((s) => ({ ...s, error: e.message }))), []);
  useEffect(() => {
    reload();
    const t = setInterval(() => !document.hidden && reload(), every);
    return () => clearInterval(t);
  }, [reload, every]);
  return { ...state, reload };
}

export default function RoadTogether({ code, canPlay }) {
  return code ? <Party code={code.toUpperCase()} canPlay={canPlay} /> : <Lobbies canPlay={canPlay} />;
}

const linkOf = (code) => `/games?play=road&view=together&room=${code}`;

// --- the lobbies

function Lobbies({ canPlay }) {
  const { data, error } = useParties(15_000);
  const [form, setForm] = useState(false);
  return (
    <>
      <section className="card min-w-0">
        <CardBar title="Road to F1" />
        <div className="space-y-5 p-4 sm:p-6">
          <RoadTabs value="together" />
          <p className="text-sm leading-relaxed text-medium">
            Two to four of you start in karts in the same year and race each other for ten seasons. Everybody picks at the same time, there is a clock, and the best career wins. Allow about 25 minutes.
          </p>
          {data?.mine && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand bg-brand/10 p-4">
              <p className="text-sm font-bold text-dark">{data.mine.running ? "Your race is still on." : "You are in a lobby."}</p>
              <Link className="btn-primary h-11 px-6" to={linkOf(data.mine.code)}>{data.mine.running ? "Back to the race" : "Back to the lobby"}</Link>
            </div>
          )}
          {!data ? (
            error ? <Notice kind="error">{error}</Notice> : <Skeleton className="h-32 w-full rounded-xl" />
          ) : (
            <div>
              <h3 className="text-sm font-bold text-dark">Open lobbies</h3>
              {data.lobbies.length ? (
                <ul className="mt-2 divide-y divide-border rounded-xl border border-border">
                  {data.lobbies.map((l) => (
                    <li key={l.code} className="flex items-center gap-3 px-4 py-3">
                      <span className="flex -space-x-2">
                        {l.players.map((p, i) => <DriverAvatar key={i} name={p.name} photoUrl={p.photoUrl} color="#4251a8" size={28} />)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-bold text-dark">{l.players.map((p) => p.name).join(", ")}</span>
                        <span className="block text-xs text-light">{l.players.length} of {l.max} drivers</span>
                      </span>
                      <Link className="btn-secondary h-11 border border-border px-5" to={linkOf(l.code)}>Join</Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 rounded-xl border border-border px-4 py-5 text-sm text-light">Nobody is waiting right now. Open a lobby, and everybody on the Games page sees it.</p>
              )}
            </div>
          )}
          {!canPlay ? <SignIn /> : !data?.mine && (form ? <OpenForm onBack={() => setForm(false)} /> : (
            <button type="button" className="btn-primary h-11 w-full px-6 sm:w-auto" onClick={() => setForm(true)}>Open a lobby</button>
          ))}
        </div>
      </section>
      <HowItWorks />
    </>
  );
}

function HowItWorks() {
  return (
    <section className="card">
      <CardBar title="How it works" />
      <ul className="list-disc space-y-2 py-4 pl-9 pr-5 text-sm leading-relaxed text-medium">
        <li>One year each in karts, Formula 4, Formula 3 and Formula 2, then six in Formula 1.</li>
        <li>If two of you want the same seat, the better reputation gets it. You can still become teammates a year later.</li>
        <li>Do not answer in time and the game picks something safe for you.</li>
        <li>Titles count most, then wins and podiums.</li>
      </ul>
    </section>
  );
}

// The driver you raced with last, so that the form is filled in.
const MINE = "road-driver";
function lastDriver() {
  try {
    return JSON.parse(localStorage.getItem(MINE)) || undefined;
  } catch {
    return undefined;
  }
}
const keepDriver = (d) => {
  try {
    localStorage.setItem(MINE, JSON.stringify(d));
  } catch {
    /* then not */
  }
};

function OpenForm({ onBack }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const begin = async (d) => {
    setBusy(true);
    setError(null);
    try {
      keepDriver(d);
      const { code } = await api.roadPartyOpen({ ...d, open });
      navigate(linkOf(code));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4 border-t border-border pt-5">
      <h3 className="font-display text-xl font-extrabold tracking-tight text-dark">Your driver</h3>
      <NewDriver last={lastDriver()} canPlay busy={busy} onBegin={begin} onBack={onBack} action="Open the lobby">
        <label className="flex cursor-pointer items-start gap-3 text-sm text-medium">
          <input type="checkbox" className="mt-0.5 h-5 w-5 accent-primary" checked={open} onChange={(e) => setOpen(e.target.checked)} />
          <span><span className="font-bold text-dark">Show it to everybody.</span> Without this, only people with your link can join.</span>
        </label>
      </NewDriver>
      {error && <Notice kind="error">{error}</Notice>}
    </div>
  );
}

// --- one lobby, one race

// Follows the room; every answer waits on the server until there is news.
function useRoom(code) {
  const [room, setRoom] = useState(null);
  const [gone, setGone] = useState(null);
  const latest = useRef(null);
  const take = useCallback((next) => {
    latest.current = mergeParty(latest.current, next, Date.now());
    setRoom(latest.current);
  }, []);
  useEffect(() => {
    const stop = new AbortController();
    (async () => {
      while (!stop.signal.aborted) {
        const began = Date.now();
        const now = latest.current;
        try {
          const next = await api.roadParty(code, now && `${now.v}.${now.step ?? ""}`, stop.signal);
          if (stop.signal.aborted) return;
          take(next);
          if (latest.current.phase === "over" || latest.current.phase === "closed") return;
          if (Date.now() - began < 300) await wait(300);
        } catch (e) {
          if (stop.signal.aborted) return;
          if (e.status === 404) return setGone(e.message);
          await wait(3000);
        }
      }
    })();
    return () => stop.abort();
  }, [code, take]);
  return { room, gone, take };
}

function Party({ code, canPlay }) {
  const navigate = useNavigate();
  const { room, gone, take } = useRoom(code);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const act = async (what, body) => {
    setBusy(true);
    setError(null);
    try {
      const next = await api.roadPartyDo(code, what, body);
      if (next.left) navigate("/games?play=road&view=together");
      else take(next);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  if (room?.career && !gone) return <Race room={room} busy={busy} error={error} onAct={act} />;
  return (
    <>
      <section className="card min-w-0">
        <CardBar title="Road to F1" right={room?.phase === "lobby" && <span className="font-mono text-xs font-bold text-light">Lobby {code}</span>} />
        <div className="space-y-5 p-4 sm:p-6">
          <RoadTabs value="together" />
          {gone || room?.phase === "closed" ? (
            <>
              <p className="text-sm text-medium">{gone || "They have started without you."}</p>
              <Link className="btn-secondary h-11 border border-border" to="/games?play=road&view=together">All lobbies</Link>
            </>
          ) : !room ? <Skeleton className="h-64 w-full rounded-xl" /> : <Lobby room={room} busy={busy} canPlay={canPlay} onAct={act} />}
          {error && <Notice kind="error">{error}</Notice>}
        </div>
      </section>
      <HowItWorks />
    </>
  );
}

function Lobby({ room, busy, canPlay, onAct }) {
  const free = room.max - room.players.length;
  return (
    <>
      <ul className="divide-y divide-border rounded-xl border border-border">
        {room.players.map((p, i) => (
          <li key={i} className={`flex items-center gap-3 px-4 py-3 ${p.me ? "bg-brand/10" : ""}`}>
            <DriverAvatar name={p.member.name} photoUrl={p.member.photoUrl} color="#4251a8" size={32} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold text-dark">{p.member.name}</span>
              <span className="flex items-center gap-1.5 text-xs text-light"><Flag code={p.country} w={16} h={11} />{p.name} #{p.number}</span>
            </span>
            {i === 0 && <span className="text-xs font-semibold text-light">Opened it</span>}
          </li>
        ))}
        {free > 0 && <li className="px-4 py-3 text-sm text-light">{free === 1 ? "One more seat" : `${free} more seats`}</li>}
      </ul>
      {room.joined ? (
        <>
          <p className="text-sm text-medium" role="status">
            {room.players.length < room.min ? "Waiting for somebody to join." : room.host ? "Ready when you are." : `Waiting for ${room.players[0].member.name} to start.`}
            {room.open ? " Everybody on the Games page can see this lobby." : " Only people with your link can join."}
          </p>
          <div className="flex flex-wrap gap-2">
            {room.host && <button type="button" className="btn-primary h-11 w-full px-6 sm:w-auto" disabled={busy || room.players.length < room.min} onClick={() => onAct("start")}>Start the race</button>}
            <CopyButton label="Copy invite link" onCopy={() => navigator.clipboard.writeText(`${location.origin}${linkOf(room.code)}`)} />
            <button type="button" className="btn-secondary h-11 w-full border border-border sm:w-auto" disabled={busy} onClick={() => onAct("leave")}>Leave</button>
          </div>
        </>
      ) : !canPlay ? <SignIn /> : free > 0 ? (
        <NewDriver last={lastDriver()} canPlay busy={busy} action="Join" onBegin={(d) => {
          keepDriver(d);
          onAct("join", d);
        }} />
      ) : <p className="text-sm text-medium">This lobby is full.</p>}
    </>
  );
}

// --- the race

function Race({ room, busy, error, onAct }) {
  const { career, step, picked } = room;
  const top = useRef(null);
  // The step this page came in on is there at once; what follows plays.
  const [first] = useState(room.v.split(".")[0] + step);
  const key = room.v.split(".")[0] + step;
  const live = key !== first && !motionOff();
  // Nothing around a season tells how it ends while it is still playing.
  const [shown, setShown] = useState(room);
  const hide = room.phase !== "call" && !!career.film && live && shown.step !== step;
  const showIt = useRef(null);
  showIt.current = () => setShown(room);
  const onShown = useCallback(() => showIt.current(), []);
  useEffect(() => {
    if (!hide) setShown(room);
  }, [room, hide]);
  const told = hide ? shown : room;

  const over = room.phase === "over";
  const Step = STEPS[career.phase];
  const pick = (option, start) => onAct("pick", { step, option, start });
  const air = useBroadcast({ career, step: key, live, deadline: room.leftMs == null ? null : room.at + room.leftMs, onChoose: pick });
  const watching = useRef(false); // the picture of a race looks after itself
  watching.current = !!air.view;
  useEffect(() => {
    if (!watching.current && top.current && top.current.getBoundingClientRect().top < UNDER_MENU) top.current.scrollIntoView({ block: "start" });
  }, [step]);
  const waiting = room.players.filter((p) => p.state === "thinking" && !p.me);
  return (
    <>
      <div className="min-w-0 space-y-5">
        <section className="card">
          <CardBar title="Road to F1" right={<span className="font-mono text-xs font-bold tabular-nums text-light">Season {room.season} of {room.seasons}</span>} />
          <DriverStrip career={told.career} />
          <div className="scroll-mt-20 space-y-5 p-4 sm:p-6" ref={top}>
            {!over && <StepClock room={room} waiting={waiting} />}
            {air.view}
            {career.phase === "event" && room.note && <Notice kind="warn">{room.note}</Notice>}
            {over ? <Result room={room} /> : career.phase === "event" && !career.event ? (
              <p className="text-sm text-medium">Nothing to decide this winter.</p>
            ) : (
              <Step key={key} live={live} career={career} news={room.news} picked={picked} air={air} busy={busy || picked != null} next={picked != null ? "Waiting for the others" : room.last ? "See who won" : undefined}
                onChoose={pick} onShown={onShown} />
            )}
            {error && <Notice kind="error">{error}</Notice>}
          </div>
        </section>
        {!over && <LeaveRace onLeave={() => onAct("leave")} />}
      </div>
      <div className="min-w-0 space-y-5">
        <Table room={told} now={room} />
        <SkillsCard career={career} />
        <ScoreCard score={told.career.score} />
        <TrophyCabinet history={told.career.history} />
      </div>
    </>
  );
}

function StepClock({ room, waiting }) {
  const [now, setNow] = useState(() => Date.now());
  const until = room.leftMs == null ? null : room.at + room.leftMs;
  useEffect(() => {
    if (until == null) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  const left = until == null ? null : Math.min(Math.ceil(room.leftMs / 1000), Math.max(0, Math.ceil((until - now) / 1000)));
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg bg-surface2 px-3 py-2 text-xs font-semibold text-medium" role="status">
      <span className="min-w-0">
        {room.picked != null ? (waiting.length ? `Waiting for ${waiting.map((p) => p.name).join(" and ")}` : "All in") : waiting.length ? "Your turn, the others are choosing too" : "They are all waiting for you"}
      </span>
      {left != null && (
        <span className={`inline-flex shrink-0 items-center gap-1 font-mono text-sm font-bold tabular-nums ${left <= 10 && room.picked == null ? "text-bad" : "text-dark"}`}>
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />{left} s
        </span>
      )}
    </div>
  );
}

// Who is where; `now` for the ticks, `room` for what may be told already.
function Table({ room, now }) {
  const rows = [...room.players].sort((a, b) => b.score - a.score);
  const say = { thinking: "Choosing", ready: "Ready", away: "Away", left: "Left" };
  return (
    <section className="card">
      <CardBar title="You against each other" />
      <ol className="divide-y divide-border">
        {rows.map((p) => {
          const { state } = now.players[p.i];
          return (
            <li key={p.i} className={`flex items-center gap-3 px-4 py-2.5 sm:px-5 ${p.me ? "bg-brand/10" : ""}`}>
              <TeamCar color={p.color} team={p.team} number={p.number} kart={room.season === 1} className="h-7 w-[4.6rem] shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold text-dark">{p.name}</span>
                <span className="block truncate text-xs text-light">{p.team || p.member.name}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className="flex items-center justify-end gap-2 font-mono text-sm font-bold tabular-nums text-dark">
                  {p.titles > 0 && <span className="inline-flex items-center gap-0.5"><Trophy className="h-3.5 w-3.5 text-[color:var(--medal-1)]" aria-label="titles" />{p.titles}</span>}
                  {p.score}
                </span>
                {now.phase !== "over" && (
                  <span className={`inline-flex items-center gap-1 text-[11px] font-semibold ${state === "ready" ? "text-ok" : "text-light"}`}>
                    {state === "ready" && <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />}{say[state]}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      <p className="border-t border-border px-4 py-3 text-xs leading-relaxed text-light sm:px-5">The number is the career score. Yours is broken down below.</p>
    </section>
  );
}

function LeaveRace({ onLeave }) {
  const [sure, setSure] = useState(false);
  if (!sure) return <button type="button" className="min-h-[36px] text-xs font-semibold text-light underline-offset-2 hover:text-dark hover:underline" onClick={() => setSure(true)}>Leave the race</button>;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="font-bold text-dark">Leave for good? The game drives on for you.</span>
      <button type="button" className="btn-primary" onClick={onLeave}>Leave</button>
      <button type="button" className="btn-secondary border border-border" onClick={() => setSure(false)}>Stay</button>
    </div>
  );
}

function Result({ room }) {
  const [win] = room.result;
  const me = room.players.find((p) => p.me).i;
  return (
    <>
      <div className="flex items-center gap-4 rounded-xl bg-[#0b1220] p-5 text-white">
        <Trophy className="h-10 w-10 shrink-0 text-[#ffd24a]" aria-hidden="true" />
        <div className="min-w-0">
          <h3 className="font-display text-2xl font-extrabold leading-tight tracking-tight">{win.i === me ? "You had the best career" : `${win.name} had the best career`}</h3>
          <p className="mt-1 text-sm text-white/80">{win.rank}, {win.score} points</p>
        </div>
      </div>
      <ol className="divide-y divide-border rounded-xl border border-border">
        {room.result.map((r, k) => (
          <li key={r.i} className={`flex items-center gap-3 px-4 py-3 ${r.i === me ? "bg-brand/10" : ""}`}>
            <span className="w-9 shrink-0 font-display text-lg font-extrabold text-dark">{ordinal(k + 1)}</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 text-sm font-bold text-dark"><Flag code={r.country} w={18} h={13} /><span className="truncate">{r.name} #{r.number}</span></span>
              <span className="block text-xs text-light">
                {r.totals.titles} {r.totals.titles === 1 ? "title" : "titles"}, {r.totals.teamTitles} with the team, {r.totals.wins} {r.totals.wins === 1 ? "win" : "wins"}, {r.totals.podiums} {r.totals.podiums === 1 ? "podium" : "podiums"}
              </span>
            </span>
            <span className="font-mono text-base font-bold tabular-nums text-dark">{r.score}</span>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Link className="btn-primary h-11 w-full px-6 sm:w-auto" to="/games?play=road&view=together">Play again</Link>
        <CopyButton label="Copy result" onCopy={() => navigator.clipboard.writeText(partyText({ result: room.result, url: `${gamesUrl()}?play=road&view=together` }))} />
      </div>
    </>
  );
}
