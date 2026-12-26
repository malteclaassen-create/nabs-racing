import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Copy, Eraser, Undo2 } from "lucide-react";
import { api } from "../api/client.js";
import { DriverAvatar, Notice } from "../components/ui.jsx";
import Flag from "../components/Flag.jsx";
import { useApi } from "../hooks/useApi.js";
import { useFold } from "./GamesBoard.jsx";
import { drawText, lightsText, roadInFrame, thinned } from "./gamesPage.mjs";

// ---------------------------------------------------------------------------
// The two games of skill on /games: Lights Out and Draw the Track. The page
// around them is Games.jsx, the scoring is on the server.
// ---------------------------------------------------------------------------

export const gamesUrl = () => `${window.location.origin}/games`;

// A button that says for two seconds how it went.
export function CopyButton({ label, onCopy }) {
  const [said, setSaid] = useState(null);
  const click = async () => {
    try {
      setSaid((await onCopy()) || "Copied");
    } catch {
      setSaid("Couldn't copy");
    }
    setTimeout(() => setSaid(null), 2000);
  };
  return (
    <button type="button" onClick={click} className="btn-secondary shrink-0 gap-2 border border-border">
      <Copy className="h-4 w-4" aria-hidden="true" />
      {said || label}
    </button>
  );
}

// Today's five best at this game.
export function TodayBest({ rows, unit }) {
  const { shown, more } = useFold(rows, 5, "border-t border-border");
  if (!rows?.length) return null;
  return (
    <div>
      <h3 className="text-sm font-bold text-dark">Best today</h3>
      <ol className="mt-1 divide-y divide-border">
        {shown.map((r, i) => (
          <li key={i} className="flex items-center gap-3 py-2 text-sm">
            <span className="w-4 shrink-0 text-right font-mono text-xs font-bold tabular-nums text-light">{i + 1}</span>
            <DriverAvatar name={r.name} photoUrl={r.photoUrl} color="#4251a8" size={24} />
            <span className={`min-w-0 flex-1 truncate ${r.me ? "font-bold text-dark" : "text-medium"}`}>{r.name}</span>
            <span className="font-mono font-bold tabular-nums text-dark">
              {r.value}
              {unit}
            </span>
          </li>
        ))}
      </ol>
      {more}
    </div>
  );
}

// The start line, and an arrow beside it for the way the lap goes. `size` is
// how large the whole circuit is in the picture's own units.
export function StartMark({ start, size, className = "stroke-accent" }) {
  const { x, y, dx, dy, out } = start;
  const turn = (Math.atan2(dy, dx) * 180) / Math.PI;
  const u = size / 100;
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn}) scale(${u})`} className={className} strokeLinecap="round" strokeLinejoin="round" fill="none">
      <title>Start line and direction</title>
      <Chequers width={10} square={1.7} />
      <path d={`M-1,${out * 8.5} h10 m-3.4,-3 l3.4,3 l-3.4,3`} strokeWidth={1.6} />
    </g>
  );
}

// A chequered line across the road, at 0,0 and square to the way the lap goes.
function Chequers({ width, square }) {
  const n = Math.round(width / square);
  const top = (-n * square) / 2;
  return (
    <g stroke="none">
      <rect x={-square} y={top} width={square * 2} height={n * square} fill="#ffffff" />
      {Array.from({ length: n }, (_, i) => (
        <rect key={i} x={i % 2 ? 0 : -square} y={top + i * square} width={square} height={square} fill="#0b0f18" />
      ))}
    </g>
  );
}

// How wide the road and the player's line are, in shares of the pad. The same
// before and after handing in.
export const ROAD = 0.022;
export const LINE = 0.01;

// The start on the empty pad: a short piece of the road with the start line
// across it and the arrow beside it, as on the result, and words, since there is no circuit around it
// to explain it.
export function PadStart({ start, frame, hint }) {
  const { x, y, dx, dy, out } = start;
  const [back, ahead] = roadInFrame(start, frame);
  const turn = (Math.atan2(dy, dx) * 180) / Math.PI;
  // Beside the road, on the side away from the circuit, and inside the pad.
  const off = out * 112; // past the arrow
  const side = { x: x - dy * off, y: y + dx * off };
  const right = side.x >= x;
  const room = right ? SIZE - side.x : side.x;
  const flip = room < 260;
  const label = flip ? { x: x + (dy * off) / 2, y: y - (dx * off) / 2, right: !right } : { ...side, right };
  return (
    <g>
      <path d={`M${-back},0 H${ahead}`} transform={`translate(${x} ${y}) rotate(${turn})`} stroke="currentColor" strokeWidth={ROAD * SIZE} strokeLinecap="round" opacity={0.25} />
      <StartMark start={start} size={SIZE * 0.74} />
      {/* Gone with the first stroke, or it would sit under the drawing. */}
      {hint && (
        <text textAnchor={label.right ? "start" : "end"} className="fill-current stroke-surface2 text-dark" strokeWidth={22} strokeLinejoin="round" paintOrder="stroke" fontSize={38} fontWeight={700}>
          {/* Two lines hang down from here, so above a level road they start higher. */}
          <tspan x={label.x} y={label.y + (label.y < y ? -34 * Math.abs(dx) : 20 * Math.abs(dx))}>
            Start / Finish
          </tspan>
          <tspan x={label.x} dy={42} className="fill-current text-light" fontSize={32} fontWeight={400}>
            Draw from here
          </tspan>
        </text>
      )}
    </g>
  );
}

// --- Lights Out ---------------------------------------------------------------------

export const isTyping = (el) => !!el?.closest?.("input, textarea, select, button, a, [contenteditable]");

// phase: idle -> asking (the server writes the start down) -> lit (1 to 5 on)
// -> go (out, the clock runs) -> sending -> idle. A press while lit is a jump.
// `calls`: where the starts and times go in the endless mode, which has no last
// start (`tries` is null).
export function LightsGame({ state, day, canPlay, onState, calls }) {
  const [phase, setPhase] = useState("idle");
  const [on, setOn] = useState(0);
  const [last, setLast] = useState(null); // { ms } of the start just made
  const [error, setError] = useState(null);
  const [unsent, setUnsent] = useState(null);
  const live = useRef({ phase: "idle", timers: [], outAt: null, lit: 0, restAt: 0 });
  const pad = useRef(null);

  const go = (p) => {
    live.current.phase = p;
    setPhase(p);
  };
  const clearTimers = () => {
    live.current.timers.forEach(clearTimeout);
    live.current.timers = [];
  };
  useEffect(() => clearTimers, []);

  const send = async (ms) => {
    go("sending");
    setError(null);
    try {
      const next = await (calls ? calls.finish(ms) : api.lightsFinish(day, ms));
      setUnsent(null);
      setLast(next.attempts.at(-1));
      onState(next);
    } catch (e) {
      // The start is used either way, so the time is kept to send it again.
      setUnsent({ ms });
      setError(e.message);
    }
    // A double click must not run straight into the next start.
    live.current.restAt = performance.now() + 900;
    go("idle");
  };

  const start = async () => {
    go("asking");
    setError(null);
    setLast(null);
    let run;
    try {
      run = await (calls ? calls.start() : api.lightsStart(day));
    } catch (e) {
      setError(e.message);
      go("idle");
      return;
    }
    if (!pad.current) return; // left the page meanwhile
    live.current.outAt = null;
    live.current.lit = 0;
    setOn(0);
    go("lit");
    const at = (ms, fn) => live.current.timers.push(setTimeout(fn, ms));
    for (let i = 1; i <= 5; i++) at(i * 1000, () => {
      live.current.lit = i;
      setOn(i);
    });
    at(5000 + run.hold, () =>
      // Drawn in one frame, and the clock starts with the next one: that is
      // when the lights are really out on the screen.
      requestAnimationFrame(() => {
        if (live.current.phase !== "lit") return;
        flushSync(() => {
          setOn(0);
          go("go");
        });
        // A frame's own time can be an old one when the page was held up.
        const drawn = performance.now();
        requestAnimationFrame((t) => (live.current.outAt = Math.max(t, drawn)));
      })
    );
  };

  const press = (stamp) => {
    const { phase: p, outAt, lit, restAt } = live.current;
    if (p === "idle") {
      if (canPlay && !state.done && !unsent && performance.now() >= restAt) start();
    } else if (p === "lit" && lit === 0) {
      // Nothing is on yet: the second half of a double click, not a jump.
    } else if (p === "lit" || (p === "go" && outAt === null)) {
      clearTimers();
      setOn(0);
      send(null);
    } else if (p === "go") send(Math.max(0, stamp - outAt));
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

  const left = state.tries - state.attempts.length;
  const running = phase === "lit" || phase === "go";
  const text = {
    asking: ["Get ready", ""],
    lit: ["Wait for it", "Press when all five go out"],
    go: ["Go!", ""],
    sending: ["", ""],
    idle: last
      ? [last.jump ? "Jump start" : `${last.ms} ms`, state.done ? "" : "Press for the next start"]
      : state.done
        ? [state.best == null ? "No time today" : `${state.best} ms`, state.best == null ? "" : "Your best today"]
        : [canPlay ? "Press to start" : "Lights Out", canPlay ? "Tap here or use the space bar" : ""],
  }[phase];

  return (
    <>
      <p className="text-sm text-medium">
        When the five red lights go out, press as fast as you can. {calls ? "As many starts as you like." : "Five starts a day, the best one counts."}
      </p>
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
        disabled={!running && phase === "idle" && (!canPlay || state.done || !!unsent)}
        className="flex w-full touch-manipulation select-none flex-col items-center gap-6 rounded-xl bg-[#0b0f18] px-3 py-8 text-white sm:py-10"
      >
        <span className="flex gap-2.5 sm:gap-4" aria-hidden="true">
          {[1, 2, 3, 4, 5].map((i) => (
            <span key={i} className="flex flex-col gap-2 rounded-lg bg-black p-1.5 ring-1 ring-white/10 sm:p-2">
              {[0, 1].map((k) => (
                <span
                  key={k}
                  className={`h-9 w-9 rounded-full sm:h-14 sm:w-14 ${i <= on ? "bg-[#ff1e1e] shadow-[0_0_24px_rgba(255,30,30,0.75)]" : "bg-[#242a36]"}`}
                />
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
      {unsent && phase === "idle" && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary" onClick={() => send(unsent.ms)}>
            Send it again
          </button>
          <button type="button" className="btn-secondary" onClick={() => setUnsent(null)}>
            Skip this start
          </button>
        </div>
      )}
      {state.attempts.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <ol className="flex flex-wrap gap-x-5 gap-y-2">
            {state.attempts.map((a, i) => (
              <li key={i} className="text-sm">
                <span className="block font-mono text-[10px] font-bold uppercase tracking-wide text-light">{calls ? (i === state.attempts.length - 1 ? "Last" : `${state.attempts.length - 1 - i} ago`) : `Start ${i + 1}`}</span>
                <span className={`font-mono font-bold tabular-nums ${a.ms != null && a.ms === state.best ? "text-ok" : "text-dark"}`}>
                  {a.ms != null ? `${a.ms} ms` : a.jump ? "Jump" : "Lost"}
                </span>
              </li>
            ))}
          </ol>
          {state.done ? (
            <CopyButton label="Copy result" onCopy={() => navigator.clipboard.writeText(lightsText({ state, day, url: gamesUrl() }))} />
          ) : (
            !calls && <span className="text-sm text-light">{left} left</span>
          )}
        </div>
      )}
      <p className="text-xs leading-relaxed text-light">
        {!calls && "Under 200 ms is worth 10 points, 220 is 8, 240 is 6, 260 is 5, 280 is 4, 310 is 3 and 350 is 2. Any other time gets 1. Reloading during a start uses it up. "}
        Screens and phones add a little delay, so a wired mouse helps.
      </p>
    </>
  );
}

// --- Draw the Track -------------------------------------------------------------------

export const SIZE = 1000; // the pad's own coordinates
export const pathOf = (pts) => (pts.length ? `M${pts.map((p) => p.join(",")).join(" L")}` : "");

export function DrawGame({ state, day, canPlay, onState, send = (points) => api.drawHandIn(day, points) }) {
  return state.done ? <DrawResult state={state} day={day} /> : <DrawPad state={state} endless={day === "endless"} canPlay={canPlay} onState={onState} send={send} />;
}

export function TrackName({ track }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Flag code={track.country} title={track.countryName} w={40} h={30} />
      <div className="min-w-0 break-words font-display text-2xl font-extrabold uppercase tracking-tight text-dark">{track.name}</div>
    </div>
  );
}

// As wide and as tall as the circuit, the same on the pad and on the result.
export function Outer({ frame, width, dash }) {
  const [x, y, w, h] = frame;
  return <rect x={x} y={y} width={w} height={h} stroke="currentColor" strokeWidth={width} strokeDasharray={dash} opacity={0.35} />;
}

function DrawPad({ state, endless, canPlay, onState, send }) {
  const [strokes, setStrokes] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const pointer = useRef(null);
  const pts = strokes.flat();

  const place = (e, box) => [
    Math.round(((e.clientX - box.left) / box.width) * SIZE),
    Math.round(((e.clientY - box.top) / box.height) * SIZE),
  ];
  const down = (e) => {
    if (!canPlay || busy || pointer.current !== null || e.button !== 0) return;
    pointer.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = place(e, e.currentTarget.getBoundingClientRect());
    setStrokes((s) => [...s, [p]]);
  };
  const move = (e) => {
    if (e.pointerId !== pointer.current) return;
    const box = e.currentTarget.getBoundingClientRect();
    const events = e.nativeEvent.getCoalescedEvents?.() || [];
    const added = (events.length ? events : [e]).map((x) => place(x, box));
    setStrokes((s) => {
      const line = [...s.at(-1)];
      for (const p of added) {
        const q = line.at(-1);
        if (Math.hypot(p[0] - q[0], p[1] - q[1]) >= 4) line.push(p);
      }
      return [...s.slice(0, -1), line];
    });
  };
  const up = (e) => {
    if (e.pointerId === pointer.current) pointer.current = null;
  };
  const handIn = async () => {
    setBusy(true);
    setError(null);
    try {
      onState(await send(thinned(pts, 400)));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  const enough = pts.length >= 12;
  return (
    <>
      <p className="text-sm text-medium">Draw this circuit from memory. The start line is already there: begin on it, follow the arrow and draw one whole lap. The dashed frame is as wide and as tall as the circuit, so your lap should touch all four sides.{!endless && " You can hand in one drawing a day."}</p>
      <TrackName track={state.track} />
      <div className="mx-auto max-w-md">
        <svg
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          className={`block aspect-square w-full touch-none select-none rounded-xl border border-border bg-surface2 text-dark ${canPlay ? "cursor-crosshair" : "opacity-60"}`}
          fill="none"
          role="img"
          aria-label={`Drawing pad for ${state.track.name}`}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        >
          <Outer frame={state.frame} width={4} dash="18 16" />
          {state.start && <PadStart start={state.start} frame={state.frame} hint={canPlay && pts.length === 0} />}
          {enough && (
            <path d={`M${pts.at(-1).join(",")} L${pts[0].join(",")}`} stroke="currentColor" strokeWidth={6} strokeDasharray="14 18" opacity={0.35} />
          )}
          <path d={pathOf(pts)} stroke="currentColor" strokeWidth={LINE * SIZE} strokeLinejoin="round" strokeLinecap="round" />
        </svg>
        {canPlay && (
          <div className="mt-3 flex gap-2">
            <button type="button" className="btn-secondary gap-2 border border-border" disabled={!strokes.length || busy} onClick={() => setStrokes((s) => s.slice(0, -1))}>
              <Undo2 className="h-4 w-4" aria-hidden="true" />
              Undo
            </button>
            <button type="button" className="btn-secondary gap-2 border border-border" disabled={!strokes.length || busy} onClick={() => setStrokes([])}>
              <Eraser className="h-4 w-4" aria-hidden="true" />
              Clear
            </button>
            <button type="button" className="btn-primary ml-auto" disabled={!enough || busy} onClick={handIn}>
              Hand it in
            </button>
          </div>
        )}
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      <p className="text-xs leading-relaxed text-light">
        Lift the pen and the next line carries on from where you stopped. The last gap is closed for you. A little too big or too small is fine.
      </p>
    </>
  );
}

function DrawResult({ state, day }) {
  const { outline, drawing, track, pct, points } = state;
  // The pad again, so everything is where it was while drawing.
  const box = outline.view;
  const [, , w, h] = outline.outer;
  const copy = useCallback(() => copyPicture({ box, drawing, track, pct, day }), [drawing, track, pct, day]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <TrackName track={track} />
        <div className="sm:text-right" role="status">
          <div className="font-display text-4xl font-extrabold tabular-nums text-dark">{pct}%</div>
          {day !== "endless" && (
            <div className="text-sm text-light">
              {points} {points === 1 ? "point" : "points"}
            </div>
          )}
        </div>
      </div>
      <div className="mx-auto max-w-md">
        <svg viewBox={box.join(" ")} className="block aspect-square w-full rounded-xl border border-border bg-surface2 text-dark" fill="none" role="img" aria-label="Your drawing over the real circuit">
          <Outer frame={outline.outer} width={box[2] * 0.004} dash={`${box[2] * 0.018} ${box[2] * 0.016}`} />
          <path d={outline.path} stroke="currentColor" strokeWidth={ROAD * box[2]} opacity={0.25} strokeLinejoin="round" />
          {outline.start && <StartMark start={outline.start} size={Math.max(w, h)} className="stroke-current" />}
          <path d={drawing} className="stroke-accent" strokeWidth={LINE * box[2]} strokeLinejoin="round" />
        </svg>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-5 text-sm text-medium">
          <span className="inline-flex items-center gap-2">
            <span className="h-1 w-6 rounded bg-accent" aria-hidden="true" />
            Yours
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="h-2.5 w-6 rounded bg-current opacity-30" aria-hidden="true" />
            The circuit
          </span>
        </div>
        <CopyButton label="Copy picture" onCopy={copy} />
      </div>
      {day !== "endless" && <OthersDrew outline={outline} />}
    </>
  );
}

// What the others handed in today. Tomorrow the drawings are gone.
function OthersDrew({ outline }) {
  const { data } = useApi(useCallback(() => api.drawOthers(), []));
  const { shown, more } = useFold(data?.drawings, 6, "mt-3 rounded-lg border border-border");
  if (!data) return null;
  const box = outline.view;
  return (
    <section className="border-t border-border pt-5">
      <h3 className="text-sm font-bold text-dark">What the others drew</h3>
      <p className="mt-0.5 text-xs text-light">{shown.length ? "Only today. Tomorrow they are gone." : "Nobody else has handed one in yet."}</p>
      <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {shown.map((d, i) => (
          <li key={i} className="min-w-0">
            <svg viewBox={box.join(" ")} className="block aspect-square w-full rounded-lg border border-border bg-surface2 text-dark" fill="none" role="img" aria-label={`The drawing by ${d.name}`}>
              <path d={outline.path} stroke="currentColor" strokeWidth={ROAD * box[2]} opacity={0.2} strokeLinejoin="round" />
              <path d={d.drawing} className="stroke-accent" strokeWidth={LINE * 1.6 * box[2]} strokeLinejoin="round" />
            </svg>
            <div className="mt-1.5 flex items-center gap-2 text-xs">
              <DriverAvatar name={d.name} photoUrl={d.photoUrl} color="#4251a8" size={20} />
              <span className="min-w-0 flex-1 truncate text-medium">{d.name}</span>
              <span className="font-mono font-bold tabular-nums text-dark">{d.pct}%</span>
            </div>
          </li>
        ))}
      </ul>
      {more}
    </section>
  );
}

// The drawing alone as a picture for Discord, without the circuit behind it, so
// it spoils nothing. Where a browser cannot copy pictures it is saved instead.
async function copyPicture({ box, drawing, track, pct, day }) {
  const paint = async () => {
    const c = document.createElement("canvas");
    c.width = 1000;
    c.height = 1000;
    const g = c.getContext("2d");
    g.fillStyle = "#0b0f18";
    g.fillRect(0, 0, 1000, 1000);
    g.fillStyle = "#ffffff";
    let size = 52;
    do g.font = `800 ${size}px sans-serif`;
    while (g.measureText(track.name).width > 660 && --size > 24);
    g.fillText(track.name, 60, 96);
    g.textAlign = "right";
    g.font = "800 72px sans-serif";
    g.fillText(`${pct}%`, 940, 104);
    g.textAlign = "left";
    g.font = "28px sans-serif";
    g.fillStyle = "#94a3b8";
    g.fillText(drawText({ day }), 60, 950);
    const [x, y, w, h] = box;
    const k = Math.min(860 / w, 700 / h);
    g.translate(500 - (x + w / 2) * k, 520 - (y + h / 2) * k);
    g.scale(k, k);
    g.lineWidth = 9 / k;
    g.lineJoin = "round";
    g.strokeStyle = "#f8b0c8";
    g.stroke(new Path2D(drawing));
    return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("no picture"))), "image/png"));
  };
  if (window.ClipboardItem && navigator.clipboard?.write) {
    try {
      // The promise goes in as it is: Safari only allows the copy in the click.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": paint() })]);
      return "Copied";
    } catch {
      /* saved instead */
    }
  }
  const url = URL.createObjectURL(await paint());
  const a = document.createElement("a");
  a.href = url;
  a.download = `nabs-draw-${day}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return "Saved";
}
