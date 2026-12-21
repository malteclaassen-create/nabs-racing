import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api/client.js";
import { getUserToken } from "../../hooks/useAuth.js";

// ---------------------------------------------------------------------------
// One puzzle being played (backend lib/games). The server holds the answer and
// says what each move did; this keeps the moves made so far and sends them
// with each new one.
//
// A signed-in member's daily or duel go is kept by the server, which only
// takes the next move from the list. Everybody else (and every practice round)
// has the moves replayed from here, and a visitor's daily go is kept in the
// browser so a reload doesn't lose it.
// ---------------------------------------------------------------------------

const LOCAL_PREFIX = "nabs_game_";

function readLocal(game, key) {
  if (!key?.startsWith("daily:")) return [];
  try {
    const v = JSON.parse(localStorage.getItem(`${LOCAL_PREFIX}${game}_${key}`) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function writeLocal(game, key, moves) {
  if (!key?.startsWith("daily:")) return;
  try {
    localStorage.setItem(`${LOCAL_PREFIX}${game}_${key}`, JSON.stringify(moves));
    // Yesterday's and older are of no use any more.
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith(`${LOCAL_PREFIX}${game}_daily:`) && k !== `${LOCAL_PREFIX}${game}_${key}`) localStorage.removeItem(k);
    }
  } catch {
    /* private mode: the go just isn't remembered */
  }
}

export function newPracticeKey() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `practice:${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

// `key` null = today's puzzle. Pass `enabled: false` to hold off opening it
// (the trivia waits for its Start button, since its clock starts on opening).
export function useGame(game, key, { enabled = true, onDone } = {}) {
  const [res, setRes] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [moveError, setMoveError] = useState(null);
  const [busy, setBusy] = useState(false);
  const moves = useRef([]);
  const shownAt = useRef(0);
  const busyRef = useRef(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      // Signed in, the server has the moves; what a visitor played in this
      // browser earlier must not be sent on as theirs.
      const local = getUserToken() ? [] : readLocal(game, key);
      const r = await api.gamePlay(game, key, local);
      moves.current = r.saved ? Array(r.moves).fill({}) : local.slice(0, r.moves);
      shownAt.current = performance.now() - (r.elapsedMs || 0);
      setRes(r);
    } catch (e) {
      setLoadError(e);
    }
  }, [game, key]);

  useEffect(() => {
    setRes(null);
    moves.current = [];
    if (enabled) load();
  }, [load, enabled]);

  // Make a move. Resolves to true when the server took it.
  const send = useCallback(
    async (move) => {
      if (busyRef.current || !res || res.done) return false;
      busyRef.current = true;
      setBusy(true);
      setMoveError(null);
      const ms = Math.round(performance.now() - shownAt.current);
      const next = [...moves.current, { ...move, ms }];
      try {
        const r = await api.gamePlay(game, res.key, next);
        moves.current = r.saved ? Array(r.moves).fill({}) : next.slice(0, r.moves);
        if (!r.saved) writeLocal(game, r.key, moves.current);
        shownAt.current = performance.now() - (r.elapsedMs || 0);
        setRes(r);
        return r.moves === next.length;
      } catch (e) {
        setMoveError(e.message || "That didn't go through");
        return false;
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [game, res]
  );

  // Tell the page once the go is over (the board then shows it).
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const finished = !!res?.done;
  useEffect(() => {
    if (finished) doneRef.current?.(res);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished]);

  return { res, view: res?.view || null, loadError, moveError, setMoveError, busy, send, reload: load };
}
