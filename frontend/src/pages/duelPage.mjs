// The parts of the quiz duel (GamesDuel.jsx) that need no React.
import { longText } from "./chessPage.mjs";

export const PACK_NAME = { nabs: "NABS", f1: "Formula 1", mixed: "NABS and Formula 1" };

export const duelLink = (id) => `/games?play=billion&view=duel${id ? `&duel=${id}` : ""}`;

// Who stands left and who right: you first when you are in it.
export const sidesOf = (duel) => (duel.mySide === "to" ? ["to", "by"] : ["by", "to"]);

// "You won", "Ann won" or "A draw", and the score from the left to the right.
export function resultText(duel) {
  const [left, right] = sidesOf(duel);
  const title =
    duel.result === "draw" ? "A draw" : duel.result === duel.mySide ? "You won" : `${duel[duel.result]?.name || "Member"} won`;
  return { title, score: `${duel.scores[left]} to ${duel.scores[right]}` };
}

// The line under a name in the lists.
export function duelDetail(duel) {
  const left = `${longText(duel.leftMs)} left`;
  const pack = PACK_NAME[duel.pack];
  if (duel.status === "active") return `${duel.myTurn ? "Your turn" : "Waiting for them"} · ${left}`;
  if (duel.mySide === "by") return duel.myTurn ? `${pack} · you have not played yet` : `${pack} · ${left}`;
  return `${pack} · ${left}`;
}

// What the overview of the games says about duels, or nothing.
export function duelNote(duels) {
  if (duels?.waiting > 0) return duels.waiting === 1 ? "A quiz duel is waiting for you" : `${duels.waiting} quiz duels are waiting for you`;
  if (duels?.open > 0) return duels.open === 1 ? "A quiz duel is open to anyone" : `${duels.open} quiz duels are open to anyone`;
  return null;
}
