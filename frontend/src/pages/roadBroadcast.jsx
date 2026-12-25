import { useEffect, useMemo, useState } from "react";
import { motionOff } from "../hooks/motion.js";
import RoadRace3D from "./RoadRace3D.jsx";
import { has3D } from "./review/Object3D.jsx";

// ---------------------------------------------------------------------------
// When a big race of Road to F1 is shown in 3D (RoadRace3D.jsx), alone and
// together. One picture stays up from the grid to the flag while the steps of
// the career change below it. Only the last race of a year begins on the grid
// (`day.lights`), the others are joined halfway. Karts, lite graphics and devices without 3D keep
// the flat film (RoadRace.jsx), and so does whoever switches this off.
// ---------------------------------------------------------------------------

const KEY = "nabs-road-3d";
const wanted = () => {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
};
const load = () => Promise.all([import("../utils/roadScene3d.js"), import("../utils/formula25Model.js").then((m) => m.loadFormula25())]);

// `step` names the step the career is on, `live` whether it came while the page
// was open. `onChoose(option, start)` answers false if it did not get through.
// `deadline`: when the server stops waiting (together only).
export function useBroadcast({ career, step, live, deadline, onChoose }) {
  const [want, setWant] = useState(wanted);
  const [failed, setFailed] = useState(false);
  const [seen, setSeen] = useState(null); // the step whose film is over
  const [armed, setArmed] = useState(null); // { step, option, sent }: on the grid
  const { phase, film, day, year } = career || {};
  const able = !failed && !motionOff() && has3D();
  const can = able && want;
  const grid = can && phase === "raceday" && !!day.outline && armed?.step === step;
  const on = can && live && !!film?.outline;
  const filming = on && !grid && seen !== step;
  const shown = filming || grid || (on && phase === "call");

  // Fetched while the plan is still being made, not when the lights are due.
  const soon = can && phase === "raceday" && !!day.outline;
  useEffect(() => {
    if (soon) load().catch(() => {});
  }, [soon]);

  const send = async (start) => {
    if (!armed || armed.step !== step || armed.sent) return;
    setArmed({ ...armed, sent: true });
    if ((await onChoose(armed.option, start)) === false) setArmed(null);
  };
  // Whoever is still on the grid when time is up starts like everybody else,
  // with the plan they picked.
  useEffect(() => {
    if (!grid || armed.sent || deadline == null) return undefined;
    const t = setTimeout(() => send(undefined), Math.max(0, deadline - Date.now() - 2500));
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grid, armed, deadline]);

  const picture = useMemo(() => (grid ? { ...day, round: day.round } : film), [grid, day, film]);
  return {
    on, filming, grid, able, want,
    toggle: () => {
      try {
        localStorage.setItem(KEY, want ? "off" : "on");
      } catch { /* private mode: for this visit only */ }
      setWant(!want);
    },
    // The plan for a big race: in the last one of the year it is followed by the lights.
    plan: (option) => (soon && day.lights ? setArmed({ step, option, sent: false }) : onChoose(option)),
    view: shown && (
      <RoadRace3D
        key={`${year}-${picture.round}`}
        film={picture}
        stage={grid ? "grid" : phase === "call" ? "first" : "last"}
        load={load}
        onStart={send}
        onDone={() => setSeen(step)}
        onFail={() => {
          setFailed(true);
          if (grid) send(undefined);
        }}
      />
    ),
  };
}
