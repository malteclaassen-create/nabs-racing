import GuessGame from "./GuessGame.jsx";
import { Clue, Outline } from "./common.jsx";
import Flag from "../Flag.jsx";

function TrackClue({ c, n }) {
  switch (c.kind) {
    case "character":
      return (
        <Clue n={n} title="The circuit">
          {c.types.length ? c.types.join(" and ") : "No particular character on file"}
          {c.km ? ` · about ${c.km.toFixed(1)} km a lap` : ""}
        </Clue>
      );
    case "layout":
      return (
        <Clue n={n} title="Layout">
          {[c.turns ? `${c.turns} turns` : null, c.opened ? `first race held in ${c.opened}` : null].filter(Boolean).join(" · ") ||
            "Not much known about this one"}
        </Clue>
      );
    case "league":
      return (
        <Clue n={n} title="In NABS">
          {c.times === 0
            ? "The league has never raced here"
            : `Raced ${c.times} ${c.times === 1 ? "time" : "times"}. Last: Round ${c.last.round} of ${c.last.seasonName}${
                c.last.winner ? `, won by ${c.last.winner}` : ""
              }`}
        </Clue>
      );
    case "outline":
      return (
        <Clue n={n} title={c.part < 1 ? "Part of the outline" : "The whole outline"}>
          <Outline path={c.path} box={c.box} part={c.part} className="mt-1 h-36 w-full text-eyebrow" />
        </Clue>
      );
    case "place":
      return (
        <Clue n={n} title="Where">
          <span className="inline-flex items-center gap-2">
            <Flag code={c.country} title={c.countryName} />
            {c.countryName}
          </span>
          {c.corner ? <span className="block text-medium">Known for: {c.corner}</span> : null}
        </Clue>
      );
    default:
      return null;
  }
}

export default function GuessTrack({ gameKey = null, onDone }) {
  return (
    <GuessGame
      game="track"
      gameKey={gameKey}
      onDone={onDone}
      renderClue={(c, i) => <TrackClue key={i} c={c} n={i + 1} />}
      optionId={(o) => o.key}
      placeholder="Type a circuit or a country"
      optionExtra={(o) => (o.country ? <Flag code={o.country} title={o.countryName} w={16} h={12} /> : null)}
      answerLabel={(a) => (
        <>
          It was <span className="font-semibold text-dark">{a.name}</span> ({a.countryName})
        </>
      )}
      shareLabel="NABS Guess the track"
    />
  );
}
