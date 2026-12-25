import { useState } from "react";
import { createRoot } from "react-dom/client";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import "../../src/index.css";
import "./preview.css";
import RoadRace3D from "../../src/pages/RoadRace3D.jsx";
import { RaceFilm, RaceResult } from "../../src/pages/RoadRace.jsx";
import { choose, startOf, viewOf } from "../../../backend/src/lib/roadToF1.js";
import * as sceneModule from "../../src/utils/roadScene3d.js";
import model from "../../public/models/nabs-25/nabs-25.glb?inline";
import races from "./races.json";

// ---------------------------------------------------------------------------
// The preview of the 3D race: one race day out of a played career, on the real
// rules of the game (backend/src/lib/roadToF1.js), here in the browser. On the
// site the same steps go through the server.
// ---------------------------------------------------------------------------

const TITLES = { Monza: "Monza, dry", Spa: "Spa, rain", Monaco: "Monaco, dry", Suzuka: "Suzuka, rain" };
const SAID = { early: "Jump start", great: "Great start", good: "Good start", fine: "Clean start", slow: "Slow start" };

let template = null;
const load = async () => {
  if (!template) {
    const raw = atob(model.slice(model.indexOf(",") + 1));
    const bytes = Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
    template = (await new GLTFLoader().parseAsync(bytes.buffer, "")).scene;
  }
  return [sceneModule, template];
};
// Everybody on the grid, before anything is known.
const gridFilm = (race, c) => ({
  name: viewOf(c).day.name, wet: c.day.wet, outline: race.outline, round: 0, lights: true,
  cars: c.day.grid.map((k) => {
    const { name, team, color, me, rival } = c.run.field[k];
    return { name, team, color, me: !!me, rival: !!rival };
  }),
});
const option = "min-h-[64px] rounded-xl border border-border bg-surface2 px-4 py-3 text-left transition hover:border-accent";

function Race({ race, onAgain, flat, onFlat }) {
  const [career, setCareer] = useState(() => ({ ...structuredClone(race.career), dice: (Math.random() * 2 ** 31) | 0 }));
  const [film, setFilm] = useState(() => gridFilm(race, career));
  const [plan, setPlan] = useState(null);
  const [stage, setStage] = useState("plan");
  const [start, setStart] = useState(null);
  const view = viewOf(career);
  const day = view.day;
  const withOutline = (f) => ({ ...f, outline: race.outline });

  const onStart = (ms) => {
    // The preview is here to show the fights: roll until one comes up.
    let next;
    for (let k = 0; k < 200; k++) {
      next = choose({ ...career, dice: (Math.random() * 2 ** 31) | 0 }, plan, { start: ms });
      if (["duel", "mirror", "together"].includes(next.day.call)) break;
    }
    setStart({ ms, ...startOf(ms) });
    setCareer(next);
    setFilm(withOutline(next.film));
    setStage("first");
  };
  const onCall = (i) => {
    const next = choose(career, i);
    setCareer(next);
    setFilm(withOutline(next.film));
    setStage("last");
  };
  return (
    <div className="space-y-4">
      {flat && stage !== "plan" && stage !== "grid" ? (
        <RaceFilm key={stage === "last" || stage === "result" ? 1 : 0} film={film} number={7} still={stage === "call"} onDone={() => setStage(stage === "last" ? "result" : "call")} />
      ) : flat || stage === "plan" ? null : (
        <RoadRace3D film={film} stage={stage === "call" ? "first" : stage === "result" ? "last" : stage}
          load={load} onStart={onStart} onDone={() => setStage((s) => (s === "last" ? "result" : "call"))} onFail={onFlat} />
      )}
      {flat && <p className="text-sm text-medium">3D läuft auf diesem Gerät nicht, deshalb siehst du den bisherigen 2D-Film.</p>}

      {stage === "plan" && (
        <section className="space-y-3">
          <p className="text-sm leading-relaxed text-medium">{day.stake} You start {day.grid}th.</p>
          <h2 className="font-display text-xl font-extrabold text-dark">How do you drive it?</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {day.options.map((o, i) => (
              <button key={i} type="button" className={option} onClick={() => {
                setPlan(i);
                if (flat) {
                  const next = choose(career, i);
                  setCareer(next);
                  setFilm(withOutline(next.film));
                  setStage("first");
                } else setStage("grid");
              }}>
                <span className="block text-sm font-bold text-dark">{o.label}</span>
                <span className="mt-1 block text-xs text-light">{o.gamble && "A gamble. "}{o.note}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      {start && stage === "first" && <Start start={start} />}
      {stage === "call" && (
        <section className="space-y-3">
          {start && <Start start={start} />}
          <h2 className="font-display text-2xl font-extrabold text-dark">{day.title}</h2>
          <p className="text-sm leading-relaxed text-medium">{day.text}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {day.options.map((o, i) => (
              <button key={i} type="button" className={option} onClick={() => onCall(i)}>
                <span className="block text-sm font-bold text-dark">{o.label}</span>
                <span className="mt-1 block text-xs text-light">{o.gamble && "A gamble. "}{o.note}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      {stage === "result" && (
        <>
          <RaceResult film={film} />
          <button type="button" className="btn-primary h-12 w-full px-6 sm:w-auto" onClick={onAgain}>Race again</button>
        </>
      )}
    </div>
  );
}

const Start = ({ start }) => (
  <p className="text-sm font-bold text-dark" role="status">
    {SAID[start.id]}{start.ms != null && start.ms >= 100 && `, ${start.ms} ms`}
  </p>
);

function Preview() {
  const [at, setAt] = useState(0);
  const [round, setRound] = useState(0);
  const [flat, setFlat] = useState(false);
  return (
    <main className="mx-auto max-w-4xl space-y-4 px-4 py-6">
      <header>
        <h1 className="font-display text-3xl font-extrabold tracking-tight text-dark">Road to F1 in 3D</h1>
        <p className="mt-1 text-sm text-medium">Vorschau: ein großes Rennen aus einer Beispielkarriere, noch nicht auf der Seite.</p>
      </header>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Strecke">
        {races.map((r, i) => (
          <button key={r.circuit} type="button" aria-pressed={i === at} className={`min-h-[44px] rounded-lg border px-4 text-sm font-bold ${i === at ? "border-accent bg-accent text-[#0b1220]" : "border-border text-medium hover:text-dark"}`} onClick={() => {
            setAt(i);
            setRound((n) => n + 1);
          }}>
            {TITLES[r.circuit]}
          </button>
        ))}
      </div>
      <Race key={`${at}-${round}`} race={races[at]} flat={flat} onFlat={() => setFlat(true)} onAgain={() => setRound((n) => n + 1)} />
    </main>
  );
}

createRoot(document.getElementById("root")).render(<Preview />);
