import { useNavigate } from "react-router-dom";
import SlidingTabs from "../components/SlidingTabs.jsx";

// The ways to play one game: today's, as many rounds as you like, and chess
// against somebody. The address says which one it is.
export default function GamesTabs({ game, value }) {
  const navigate = useNavigate();
  return (
    <SlidingTabs
      value={value}
      onChange={(v) => navigate(`/games?play=${game}${v === "today" ? "" : `&view=${v}`}`)}
      items={[
        { key: "today", label: game === "chess" ? "Daily puzzle" : "Today" },
        { key: "endless", label: "Endless" },
        ...(game === "chess" ? [{ key: "1v1", label: "1 v 1" }] : []),
      ]}
    />
  );
}
