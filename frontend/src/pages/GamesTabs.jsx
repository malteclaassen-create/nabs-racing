import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import SlidingTabs from "../components/SlidingTabs.jsx";

// Every view brings its own card, so its tabs are new ones too. They start where
// the last ones stood, and the pill glides over from there.
const stood = {}; // name -> { value, at }
function useGlide(name, value) {
  const [shown, setShown] = useState(() => (Date.now() - (stood[name]?.at || 0) < 2000 ? stood[name].value : value));
  useEffect(() => {
    const t = setTimeout(() => setShown(value), 30);
    return () => {
      clearTimeout(t);
      stood[name] = { value, at: Date.now() };
    };
  }, [name, value]);
  return shown;
}

// What the endless rounds are about: the league, real Formula 1, or both. Each
// has its own best and table.
export const PACKS = [
  { key: "nabs", label: "NABS" },
  { key: "f1", label: "F1" },
  { key: "mixed", label: "Mixed" },
];
export function PackTabs({ game, value }) {
  const navigate = useNavigate();
  return (
    <SlidingTabs
      value={useGlide(`pack-${game}`, value)}
      onChange={(v) => navigate(`/games?play=${game}&view=endless${v === "nabs" ? "" : `&pack=${v}`}`)}
      items={PACKS}
    />
  );
}

// The ways to play one game: today's, as many rounds as you like, and chess
// against somebody. The address says which one it is.
export default function GamesTabs({ game, value }) {
  const navigate = useNavigate();
  return (
    <SlidingTabs
      value={useGlide(game, value)}
      onChange={(v) => navigate(`/games?play=${game}${v === "today" ? "" : `&view=${v}`}`)}
      items={[
        { key: "today", label: game === "chess" ? "Daily puzzle" : "Today" },
        { key: "endless", label: "Endless" },
        ...(game === "chess" ? [{ key: "1v1", label: "1 v 1" }] : []),
        ...(game === "billion" ? [{ key: "duel", label: "Duel" }] : []),
        ...(game === "lights" || game === "draw" ? [{ key: "live", label: "Live" }] : []),
      ]}
    />
  );
}
