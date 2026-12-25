import { useEffect, useMemo, useRef, useState } from "react";
import { CloudRain } from "lucide-react";
import { motionOff } from "../hooks/motion.js";
import { KART_TRACK, paintOf, windowOf } from "./roadRace.mjs";
import { ordinal } from "./gamesPage.mjs";

// ---------------------------------------------------------------------------
// A big race of Road to F1 as a broadcast in 3D. In the last one of a year you
// make the start yourself (`film.lights`); the others are joined halfway.
// The scene is utils/roadScene3d.js; this is what lies over the picture.
//
//   stage "grid"   the field waits, the lights are yours: onStart(ms | null for too early)
//   stage "first"  up to the call in the middle, then onDone()
//   stage "last"   from there to the flag, then onDone()
//
// One scene for the whole race: `film` grows from the grid to the result.
// ---------------------------------------------------------------------------

const CAMERAS = [["chase", "Behind"], ["tv", "TV"], ["heli", "Helicopter"]];
const SHOWN = 5;
const LIGHT_MS = 800;
const LATEST_MS = 1300;
const SAID = { early: "jump start", great: "great start", good: "good start", fine: "clean start", slow: "slow start" };
const GLASS = "rounded-lg bg-[#0b1220]/80 text-white";

export default function RoadRace3D({ film, stage, load, onStart, onDone, onFail }) {
  const host = useRef(null);
  const scene = useRef(null);
  const cutTimer = useRef(0);
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState("chase");
  const [lit, setLit] = useState(0);
  const [phase, setPhase] = useState("wait"); // wait -> lights -> out -> gone
  const [tele, setTele] = useState(null);
  // The title card between two clips. A race that is joined halfway begins with it.
  const [cut, setCut] = useState(film.lights ? { on: false, title: "" } : { on: true, title: "Halfway" });
  const lights = useRef({ timers: [], outAt: null, phase: "wait" });
  const calls = useRef({});
  calls.current = { onStart, onDone, onFail };
  const cars = useMemo(() => film.cars.map((c) => ({ ...c, rival: c.rival || c.player, paint: paintOf(c) })), [film]);
  const me = cars.findIndex((c) => c.me);
  const first = useRef(cars);
  const racing = stage === "first" || stage === "last";

  useEffect(() => {
    let gone = false;
    load()
      .then(([{ createRoadScene }, template]) => {
        if (gone) return;
        scene.current = createRoadScene(host.current, {
          path: (film.outline || KART_TRACK).path, wet: film.wet, cars: first.current, template, onFrame: setTele,
          onCut: (title) => {
            setCut({ on: true, title });
            clearTimeout(cutTimer.current);
            cutTimer.current = setTimeout(() => setCut({ on: false, title }), 900);
          },
          onLost: () => calls.current.onFail?.(),
        });
        setReady(true);
      })
      .catch((e) => {
        console.warn("Road to F1 in 3D:", e);
        if (!gone) calls.current.onFail?.();
      });
    return () => {
      gone = true;
      clearTimeout(cutTimer.current);
      scene.current?.dispose();
      scene.current = null;
    };
    // One scene per race, whatever is learnt about it on the way.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!ready || !racing) return;
    scene.current.play(cars, { half: stage === "last" ? 1 : 0, duel: film.duel, start: film.lights }, () => calls.current.onDone?.());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, stage]);

  // What was tapped lies below the picture, and on a phone that is out of it.
  useEffect(() => {
    host.current?.parentElement.scrollIntoView({ block: "start", behavior: motionOff() ? "auto" : "smooth" });
  }, [stage]);

  const to = (p) => {
    lights.current.phase = p;
    setPhase(p);
  };
  const show = (n) => {
    setLit(n);
    scene.current?.lights(n);
  };
  const off = () => {
    lights.current.timers.forEach(clearTimeout);
    lights.current.timers = [];
  };
  useEffect(() => off, []);

  const go = (ms) => {
    off();
    show(0);
    to("gone");
    calls.current.onStart?.(ms);
  };
  const press = (stamp) => {
    const l = lights.current;
    if (stage !== "grid" || !ready) return;
    if (l.phase === "wait") {
      to("lights");
      for (let i = 1; i <= 5; i++) l.timers.push(setTimeout(() => show(i), i * LIGHT_MS));
      l.timers.push(setTimeout(() => {
        show(0);
        to("out");
        // The clock starts with the frame after the one that shows them out.
        requestAnimationFrame(() => requestAnimationFrame((t) => (l.outAt = t)));
        l.timers.push(setTimeout(() => go(LATEST_MS), LATEST_MS));
      }, 5 * LIGHT_MS + 900 + Math.random() * 1900));
    } else if (l.phase === "lights") go(null);
    else if (l.phase === "out") go(l.outAt == null ? 100 : Math.max(0, Math.round(stamp - l.outAt)));
  };
  const pressed = useRef(press);
  pressed.current = press;
  useEffect(() => {
    const key = (e) => {
      if (e.code !== "Space" || e.repeat || e.target.closest?.("button, a, input, textarea, select")) return;
      e.preventDefault();
      pressed.current(e.timeStamp);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const order = tele ? tele.now.map((_, i) => i).sort((a, b) => tele.now[a].place - tele.now[b].place) : cars.map((_, i) => i);
  const rank = order.indexOf(me) + 1;
  const out = tele?.now[me].stopped;
  const running = racing && tele?.playing;
  // Everybody who had lights to press: you, and the other players.
  const starts = stage === "first" ? cars.filter((c) => c.start).sort((a, b) => (a.start.ms ?? 9999) - (b.start.ms ?? 9999)) : [];
  return (
    <div className="relative scroll-mt-24 h-[min(74vh,34rem)] min-h-[25rem] w-full select-none overflow-hidden rounded-xl bg-[#0b1220] text-white">
      <div ref={host} className="absolute inset-0" role="img" aria-label={`The race at ${film.name}`} />
      {!ready && <p className="absolute inset-0 grid place-items-center text-sm font-bold text-white/80" role="status">The cars are on their way to the grid</p>}

      <div className={`pointer-events-none absolute inset-0 grid place-items-center bg-[#0b1220] transition-opacity duration-300 ${cut.on ? "opacity-100" : "opacity-0"}`} aria-hidden={!cut.on}>
        <p className="font-display text-4xl font-extrabold">{cut.title}</p>
      </div>

      <div className="pointer-events-none absolute inset-x-3 top-3 flex items-start justify-between gap-3">
        <div className={`${GLASS} min-w-0 px-3 py-2`}>
          <p className="flex items-center gap-2 text-sm font-bold">
            <span className="truncate">{film.name}</span>
            {film.wet && <CloudRain className="h-4 w-4 shrink-0 text-[#8fc7ff]" aria-label="wet" />}
          </p>
          <ol className="mt-1.5 space-y-0.5" aria-hidden="true">
            {windowOf(order, me, SHOWN).map(({ i, rank: r }) => (
              <li key={i} className={`flex h-5 w-36 items-center gap-2 rounded px-1 text-xs sm:w-44 ${i === me ? "bg-white/20 font-bold" : ""}`}>
                <span className="w-4 text-right font-mono tabular-nums text-white/75">{tele?.now[i].stopped ? "" : r}</span>
                <span className="h-3 w-1 rounded-sm" style={{ background: cars[i].paint }} />
                <span className={`truncate ${cars[i].rival ? "text-[#ffd24a]" : ""}`}>{cars[i].name}</span>
              </li>
            ))}
          </ol>
        </div>
        <div className="pointer-events-auto flex shrink-0 flex-col items-end gap-2">
          <div className={`${GLASS} flex p-1`} role="group" aria-label="Camera">
            {CAMERAS.map(([key, label]) => (
              <button key={key} type="button" aria-pressed={mode === key} className={`min-h-[36px] rounded-md px-2.5 text-xs font-bold ${mode === key ? "bg-white text-[#0b1220]" : "text-white/85 hover:bg-white/10"}`}
                onClick={() => {
                  setMode(key);
                  scene.current?.camera(key);
                }}>
                {key === "heli" ? <><span className="sm:hidden">Heli</span><span className="hidden sm:inline">{label}</span></> : label}
              </button>
            ))}
          </div>
          {running && <button type="button" className={`${GLASS} min-h-[36px] px-4 text-xs font-bold hover:bg-[#1b2740]`} onClick={() => scene.current?.skip()}>Skip</button>}
        </div>
      </div>

      {stage === "grid" && ready && (
        <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 px-4 pb-5">
          <div className="flex gap-2 rounded-xl bg-[#0b1220]/85 p-2.5" role="img" aria-label={`${lit} of 5 lights on`}>
            {[1, 2, 3, 4, 5].map((n) => (
              <span key={n} className="h-8 w-8 rounded-full sm:h-10 sm:w-10" style={{ background: n <= lit ? "#ff1f30" : "#2b3140", boxShadow: n <= lit ? "0 0 22px #ff1f30" : "none" }} />
            ))}
          </div>
          <button type="button" disabled={phase === "gone"} className="min-h-[60px] w-full max-w-sm touch-manipulation rounded-xl bg-[#f7aec4] px-6 font-display text-xl font-extrabold text-[#0b1220]"
            onPointerDown={(e) => {
              if (e.button === 0) press(e.timeStamp);
            }}
            onKeyDown={(e) => {
              if ((e.code !== "Space" && e.code !== "Enter") || e.repeat) return;
              e.preventDefault();
              press(e.timeStamp);
            }}>
            {phase === "gone" ? "Waiting for the others" : phase === "wait" ? `Start from ${ordinal(me + 1)}` : phase === "lights" ? "Wait for it" : "Go"}
          </button>
          <p className={`${GLASS} px-3 py-1.5 text-center text-xs`}>{phase === "gone" ? "Your start is in" : phase === "wait" ? "Press again the moment the lights go out" : "Too early costs you places"}</p>
        </div>
      )}

      {starts.length > 0 && tele?.playing && !cut.title && (
        <ul className="pointer-events-none absolute left-3 top-44 space-y-1 text-xs font-bold" role="status">
          {starts.map((c) => (
            <li key={c.name} className={`${GLASS} w-fit px-3 py-1`}>{c.me ? "You" : c.name}: {SAID[c.start.id]}{c.start.ms >= 100 && `, ${c.start.ms} ms`}</li>
          ))}
        </ul>
      )}

      {running && tele.said && (
        <p className="pointer-events-none absolute inset-x-3 bottom-28 text-center" role="status">
          <span className={`${GLASS} inline-block px-5 py-2.5 font-display text-2xl font-extrabold`}>{tele.said}</span>
        </p>
      )}

      {racing && tele && (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-end justify-between">
          <div className={`${GLASS} px-4 py-2`}>
            <p className="font-display text-4xl font-extrabold leading-none tabular-nums">{out ? "Out" : `P${rank}`}</p>
            <p className="mt-1 text-xs text-white/75">{stage === "first" && cut.title ? "Halfway" : tele.line && !out ? "Chequered flag" : `started ${ordinal(me + 1)}`}</p>
          </div>
          {running && (
            <p className={`${GLASS} px-4 py-2 text-right font-mono text-2xl font-bold tabular-nums`}>
              {tele.kmh}
              <span className="ml-1 text-xs font-normal text-white/75">km/h</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
