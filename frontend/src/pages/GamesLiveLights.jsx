import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { api } from "../api/client.js";
import { Notice } from "../components/ui.jsx";
import { isTyping } from "./GamesSkill.jsx";
import { byTime } from "./gamesLive.mjs";

// ---------------------------------------------------------------------------
// A round of Lights Out live. The server says when the lights start and how
// long they stay on; from there on it all happens here, and the time is taken
// from the moment they go out on this screen, as in the daily game
// (GamesSkill.jsx).
// ---------------------------------------------------------------------------

const JUMP_MS = 100;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Sent again when the connection failed; the server counts it once.
async function sendPress(code, n, ms) {
  for (let i = 0; ; i++) {
    try {
      return await api.liveDo(code, "press", { n, ms });
    } catch (e) {
      if ((e.status && e.status < 500) || i === 2) throw e;
      await wait(300);
    }
  }
}

// stage: ready (nothing on yet) -> lit -> go (out, the clock runs) -> done.
// `missed`: the page was not there when the lights went out.
export default function LiveLights({ room, code }) {
  const { phase, game, people, offset } = room;
  const [stage, setStage] = useState("ready");
  const [on, setOn] = useState(0);
  const [mine, setMine] = useState(null); // the time of this round, null for a jump start
  const [error, setError] = useState(null);
  const [last, setLast] = useState(null); // the round before, for as long as the next one runs
  const live = useRef({ stage: "ready", timers: [], outAt: null, n: 0 });
  const pad = useRef(null);

  const go = (s) => {
    live.current.stage = s;
    setStage(s);
  };
  const clearTimers = () => {
    live.current.timers.forEach(clearTimeout);
    live.current.timers = [];
  };

  useEffect(() => {
    if (phase === "result") setLast({ n: game.n, ...game.last });
  }, [phase, game]);

  useEffect(() => {
    if (phase !== "lit") return undefined;
    const now = live.current;
    Object.assign(now, { n: game.n, outAt: null });
    setError(null);
    setOn(0);
    if (game.pressed) {
      setMine(game.ms);
      go("done");
      return undefined;
    }
    const until = (at) => at - offset - performance.now();
    const outAt = game.startAt + 5000 + game.hold;
    if (until(outAt) <= 0) {
      go("missed");
      return undefined;
    }
    go("ready");
    const at = (time, fn) => now.timers.push(setTimeout(fn, Math.max(0, until(time))));
    for (let i = 1; i <= 5; i++) at(game.startAt + i * 1000, () => {
      if (now.stage === "ready") go("lit");
      setOn(i);
    });
    at(outAt, () =>
      // Drawn in one frame, and the clock starts with the next one: that is when
      // the lights are really out on the screen.
      requestAnimationFrame(() => {
        if (now.stage !== "lit" || now.n !== game.n) return;
        flushSync(() => {
          setOn(0);
          go("go");
        });
        const drawn = performance.now();
        requestAnimationFrame((t) => (now.outAt = Math.max(t, drawn)));
      })
    );
    return clearTimers;
    // A round is planned once, when it is told.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, game.startAt]);

  const report = async (raw) => {
    const { n } = live.current;
    clearTimers();
    setOn(0);
    setMine(raw === null || raw < JUMP_MS ? null : Math.round(raw));
    go("done");
    try {
      await sendPress(code, n, raw);
    } catch (e) {
      // Too late for the round: the result says so.
      if (e.status !== 409 && live.current.n === n) setError(e.message);
    }
  };
  const press = (stamp) => {
    const { stage: s, outAt } = live.current;
    if (phase !== "lit") return;
    if (s === "lit" || (s === "go" && outAt === null)) report(null);
    else if (s === "go") report(Math.max(0, stamp - outAt));
  };
  const pressRef = useRef(press);
  pressRef.current = press;
  useEffect(() => {
    const onKey = (e) => {
      if (e.code !== "Space" || e.repeat || (isTyping(e.target) && e.target !== pad.current)) return;
      e.preventDefault();
      pressRef.current(e.timeStamp);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const me = people.findIndex((p) => p.me);
  const timeOf = (round, i) => (round.times[i] != null ? `${round.times[i]} ms` : round.jumped.includes(i) ? "Jump start" : "No time");
  let text;
  if (phase === "result") text = [timeOf(game.last, me), `${game.last.points[me]} ${game.last.points[me] === 1 ? "point" : "points"}`];
  else
    text = {
      ready: ["Get ready", "Press when all five go out"],
      lit: ["Wait for it", "Press when all five go out"],
      go: ["Go!", ""],
      done: [mine === null ? "Jump start" : `${mine} ms`, "Waiting for the others"],
      missed: ["Too late", "You are in from the next round on"],
    }[stage];

  return (
    <>
      <button
        ref={pad}
        type="button"
        // On the way down, not on release: a click comes 50 to 100 ms late.
        onPointerDown={(e) => {
          if (e.button === 0) press(e.timeStamp);
        }}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.repeat) {
            e.preventDefault();
            press(e.timeStamp);
          }
        }}
        className="flex w-full touch-manipulation select-none flex-col items-center gap-6 rounded-xl bg-[#0b0f18] px-3 py-8 text-white sm:py-10"
      >
        <span className="flex gap-2.5 sm:gap-4" aria-hidden="true">
          {[1, 2, 3, 4, 5].map((i) => (
            <span key={i} className="flex flex-col gap-2 rounded-lg bg-black p-1.5 ring-1 ring-white/10 sm:p-2">
              {[0, 1].map((k) => (
                <span key={k} className={`h-9 w-9 rounded-full sm:h-14 sm:w-14 ${i <= on ? "bg-[#ff1e1e] shadow-[0_0_24px_rgba(255,30,30,0.75)]" : "bg-[#242a36]"}`} />
              ))}
            </span>
          ))}
        </span>
        <span className="flex h-16 flex-col items-center justify-center" role="status">
          <span className="font-display text-3xl font-extrabold uppercase tabular-nums tracking-tight">{text[0]}</span>
          <span className="text-sm text-white/70">{text[1]}</span>
        </span>
      </button>
      {error && <Notice kind="error">{error}</Notice>}
      {last ? (
        <div>
          <h3 className="text-sm font-bold text-dark">Round {last.n}</h3>
          <ol className="mt-1 divide-y divide-border">
            {byTime(last.times).map(({ i }) => (
              <li key={i} className="flex items-center gap-3 py-2 text-sm">
                <span className={`min-w-0 flex-1 truncate ${i === me ? "font-bold text-dark" : "text-medium"}`}>{people[i].name}</span>
                <span className={`shrink-0 font-mono font-bold tabular-nums ${last.times[i] == null ? "text-light" : "text-dark"}`}>{timeOf(last, i)}</span>
                <span className="w-8 shrink-0 text-right font-mono font-bold tabular-nums text-dark">{last.points[i] ? `+${last.points[i]}` : "0"}</span>
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <p className="text-sm text-medium">Tap the lights or use the space bar. The next round starts by itself.</p>
      )}
    </>
  );
}
