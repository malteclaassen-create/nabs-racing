// The parts of chess on the games page (GamesChess.jsx) that need no React.
import { Chess } from "chess.js";

// The position after a move, to show it before the server has answered.
export function afterMove(fen, m) {
  const board = new Chess(fen);
  const move = board.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
  return { fen: board.fen(), last: m.slice(0, 4), san: move.san };
}

// "4:07" on a chess clock, with tenths in the last ten seconds.
export function clockText(ms) {
  const left = Math.max(0, ms);
  if (left < 10_000) return `0:0${(Math.floor(left / 100) / 10).toFixed(1)}`;
  const s = Math.floor(left / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// "2 days", "5 hours", "12 minutes": time left in a game of days.
export function longText(ms) {
  const [n, unit] = ms >= 172_800_000 ? [ms / 86_400_000, "day"] : ms >= 3_600_000 ? [ms / 3_600_000, "hour"] : [Math.max(1, ms / 60_000), "minute"];
  const whole = Math.floor(n);
  return `${whole} ${unit}${whole === 1 ? "" : "s"}`;
}

// What a clock shows now, `since` ms after the server said how much was left.
export function leftNow(match, side, since) {
  const ms = match.clocks?.[side];
  if (ms == null) return null;
  return match.ticking && match.turn === side ? Math.max(0, ms - since) : ms;
}

const WHY = {
  mate: "Checkmate", timeout: "Out of time", stalemate: "Stalemate", material: "Not enough pieces left to win",
  repetition: "The same position three times", fifty: "Fifty moves without progress", agreed: "Both agreed", "timeout-king": "Out of time, but only a king was left to win with",
};

// How it ended, seen from the member's side of the board or from outside.
export function endText({ status, result, reason, mySide, white, black }) {
  if (status === "gone") {
    const gone = {
      unanswered: "Nobody answered this challenge in time.", withdrawn: "This challenge was taken back.",
      declined: "This challenge was turned down.", nostart: "This game never got going, so it doesn't count.",
    };
    return { title: "No game", detail: gone[reason] || "" };
  }
  const loser = result === "white" ? black : white;
  const detail = reason === "resign" ? `${loser?.me ? "You" : loser?.name || "Member"} resigned` : WHY[reason] || "";
  if (result === "draw") return { title: "Draw", detail };
  if (mySide) return { title: result === mySide ? "You won" : "You lost", detail };
  return { title: `${(result === "white" ? white : black)?.name || "Member"} won`, detail };
}

// 1. e4 e5  2. Nf3 ... as rows. A puzzle can begin with black.
export function moveRows(sans, blackFirst = false) {
  const all = blackFirst ? ["…", ...sans] : sans;
  return Array.from({ length: Math.ceil(all.length / 2) }, (_, i) => ({ n: i + 1, white: all[i * 2], black: all[i * 2 + 1] ?? null }));
}
