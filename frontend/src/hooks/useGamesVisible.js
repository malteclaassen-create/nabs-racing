import { useAuth } from "./useAuth.js";
import { getToken } from "../api/client.js";

// The games page (/games) is on the live site but not public yet: there is no
// menu entry, and the page answers with "not found" unless this browser has
// been let in. A browser is let in by opening the access link once
// (/games?access=<GAMES_ACCESS_CODE>) or a duel link (somebody who was sent a
// duel was meant to see it). Admins always see it. Flip GAMES_PUBLIC to true to
// open it up for everyone; take "/games" out of the robots list in backend
// lib/sitemap.js then too.
export const GAMES_PUBLIC = false;
export const GAMES_ACCESS_CODE = "gcarvajiax";
const STORE = "nabs_games_access";

function letIn() {
  try {
    localStorage.setItem(STORE, "1");
  } catch {
    /* private mode: it lasts as long as the page */
  }
}

function isLetIn() {
  try {
    return localStorage.getItem(STORE) === "1";
  } catch {
    return false;
  }
}

// Called by the games page with its address: the access link or a duel lets
// this browser in from then on.
export function rememberGamesAccess(pathname, search) {
  if (GAMES_PUBLIC) return;
  const code = new URLSearchParams(search).get("access");
  if (code === GAMES_ACCESS_CODE || /^\/games\/duel\//.test(pathname)) letIn();
}

export function useGamesVisible() {
  const { user } = useAuth();
  return GAMES_PUBLIC || !!user?.isAdmin || !!getToken() || isLetIn();
}
