import GuessGame from "./GuessGame.jsx";
import { Clue } from "./common.jsx";
import Flag from "../Flag.jsx";
import { countryNameOf } from "../../data/circuits.js";

function Stat({ code, value }) {
  return (
    <span className="inline-flex flex-col items-center rounded-lg bg-surface2 px-3 py-1.5">
      <span className="font-mono text-lg font-bold tabular-nums text-dark">{value ?? "–"}</span>
      <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-light">{code}</span>
    </span>
  );
}

const TIER = { 0: "Reserve", 1: "Tier 1", 2: "Tier 2" };

function DriverClue({ c, n }) {
  switch (c.kind) {
    case "ratings":
      return (
        <Clue n={n} title="Their card">
          <span className="flex gap-2">
            <Stat code="OVR" value={c.overall} />
            <Stat code="PAC" value={c.pac} />
          </span>
        </Clue>
      );
    case "ratings2":
      return (
        <Clue n={n} title="The rest of the card">
          <span className="flex flex-wrap gap-2">
            <Stat code="RAC" value={c.rac} />
            <Stat code="AWA" value={c.awa} />
            <Stat code="EXP" value={c.exp} />
          </span>
        </Clue>
      );
    case "season":
      return (
        <Clue n={n} title={c.seasonName || "This season"}>
          {c.starts === 0
            ? "No starts yet"
            : `${c.starts} ${c.starts === 1 ? "start" : "starts"} · ${c.wins} ${c.wins === 1 ? "win" : "wins"} · ${c.podiums} ${
                c.podiums === 1 ? "podium" : "podiums"
              }${c.best ? ` · best finish P${c.best}` : ""}`}
        </Clue>
      );
    case "origin":
      return (
        <Clue n={n} title="Flag and number">
          <span className="inline-flex items-center gap-2">
            {c.country ? (
              <>
                <Flag code={c.country} title={countryNameOf(c.country)} />
                {countryNameOf(c.country)}
              </>
            ) : (
              "No flag set"
            )}
            <span className="text-light">·</span>
            {c.number != null ? <span className="font-mono font-bold">#{c.number}</span> : "no number"}
          </span>
        </Clue>
      );
    case "seat":
      return (
        <Clue n={n} title="Seat">
          <span className="inline-flex items-center gap-2">
            {TIER[c.tier] || "Unknown tier"}
            {c.color && (
              <>
                <span className="text-light">· team colour</span>
                <span className="h-3.5 w-3.5 rounded-full border border-border" style={{ background: c.color }} aria-hidden="true" />
              </>
            )}
          </span>
        </Clue>
      );
    case "team":
      return (
        <Clue n={n} title="Team and name">
          {c.team || "No team"} · the name starts with <span className="font-mono font-bold">{c.initial}</span>
        </Clue>
      );
    default:
      return null;
  }
}

export default function GuessDriver({ gameKey = null, onDone }) {
  return (
    <GuessGame
      game="driver"
      gameKey={gameKey}
      onDone={onDone}
      renderClue={(c, i) => <DriverClue key={i} c={c} n={i + 1} />}
      optionId={(o) => o.id}
      placeholder="Type a driver's name"
      answerLabel={(a) => (
        <>
          It was <span className="font-semibold text-dark">{a.name}</span>
        </>
      )}
      shareLabel="NABS Guess the driver"
    />
  );
}
