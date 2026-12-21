import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Delete } from "lucide-react";
import { useGame } from "./useGame.js";
import { Result, MoveError } from "./common.jsx";
import { Skeleton, ErrorBox } from "../ui.jsx";

const ROWS = [
  ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
  ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
  ["enter", "z", "x", "c", "v", "b", "n", "m", "back"],
];

const TILE = {
  g: "bg-ok border-ok text-white",
  y: "bg-warn border-warn text-white",
  b: "bg-[#787c7e] border-[#787c7e] text-white dark:bg-[#3a3f4b] dark:border-[#3a3f4b]",
};

const RANK = { g: 3, y: 2, b: 1 };

export default function Wordle({ gameKey = null, label = "NABS Wordle", onDone }) {
  const { res, view, loadError, moveError, setMoveError, busy, send, reload } = useGame("wordle", gameKey, { onDone });
  const [typed, setTyped] = useState("");
  const [shake, setShake] = useState(false);
  const board = useRef(null);
  const scrolled = useRef(false);

  // On a phone the grid and the keyboard only fit on one screen once the
  // page header is scrolled away, so do that once when the puzzle opens.
  useEffect(() => {
    if (!view || res?.done || scrolled.current || !board.current) return;
    scrolled.current = true;
    // Wait for the page around the game to settle before measuring.
    setTimeout(() => {
      const el = board.current;
      const keys = el?.querySelector("[aria-label='Keyboard']");
      if (!keys || keys.getBoundingClientRect().bottom <= window.innerHeight - 100) return;
      const header = document.querySelector("header")?.getBoundingClientRect().bottom || 0;
      const top = el.getBoundingClientRect().top + window.scrollY - Math.max(header, 0) - 8;
      window.scrollTo({ top, behavior: "smooth" });
    }, 400);
  }, [view, res]);

  // Best colour each letter has had so far, for the keyboard.
  const keys = useMemo(() => {
    const out = {};
    for (const r of view?.rows || []) {
      [...r.guess].forEach((ch, i) => {
        const m = r.marks[i];
        if (!out[ch] || RANK[m] > RANK[out[ch]]) out[ch] = m;
      });
    }
    return out;
  }, [view]);

  const done = !!res?.done;

  const press = useCallback(
    async (k) => {
      if (done || busy) return;
      if (k === "back") return setTyped((t) => t.slice(0, -1));
      if (k === "enter") {
        if (typed.length !== 5) {
          setMoveError("Five letters, please");
          setShake(true);
          return;
        }
        const ok = await send({ guess: typed });
        if (ok) setTyped("");
        else setShake(true);
        return;
      }
      if (/^[a-z]$/.test(k)) {
        setMoveError(null);
        setTyped((t) => (t.length < 5 ? t + k : t));
      }
    },
    [done, busy, typed, send, setMoveError]
  );

  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select")) return;
      const k = e.key === "Enter" ? "enter" : e.key === "Backspace" ? "back" : e.key.toLowerCase();
      if (k === "enter" || k === "back" || /^[a-z]$/.test(k)) {
        e.preventDefault();
        press(k);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [press]);

  useEffect(() => {
    if (!shake) return;
    const t = setTimeout(() => setShake(false), 450);
    return () => clearTimeout(t);
  }, [shake]);

  if (loadError) return <ErrorBox message={loadError.message} onRetry={reload} />;
  if (!view) return <Skeleton className="mx-auto h-[420px] max-w-sm" />;

  const rows = view.rows;
  const grid = [];
  for (let i = 0; i < view.maxGuesses; i++) {
    if (i < rows.length) grid.push({ letters: [...rows[i].guess], marks: [...rows[i].marks], filled: true });
    else if (i === rows.length && !done) grid.push({ letters: [...typed.padEnd(5)], marks: [], current: true });
    else grid.push({ letters: Array(5).fill(" "), marks: [] });
  }

  const share =
    done &&
    `${label} ${res.won ? rows.length : "X"}/${view.maxGuesses}\n` +
      rows.map((r) => [...r.marks].map((m) => (m === "g" ? "🟩" : m === "y" ? "🟨" : "⬛")).join("")).join("\n");

  return (
    <div ref={board} className="mx-auto max-w-md">
      <div className="mx-auto grid max-w-[250px] gap-1.5 sm:max-w-[330px]" aria-label="Guesses">
        {grid.map((row, i) => (
          <div key={i} className={`grid grid-cols-5 gap-1.5 ${row.current && shake ? "game-shake" : ""}`}>
            {row.letters.map((ch, j) => (
              <div
                key={j}
                className={`flex aspect-square items-center justify-center rounded-md border-2 font-display text-2xl font-extrabold uppercase ${
                  row.filled ? `${TILE[row.marks[j]]} game-flip` : ch.trim() ? "border-light text-dark" : "border-border text-dark"
                }`}
                style={row.filled ? { animationDelay: `${j * 90}ms` } : undefined}
              >
                {ch.trim()}
              </div>
            ))}
          </div>
        ))}
      </div>

      <MoveError message={moveError} />

      {!done && (
        <div className="mt-4 space-y-1.5 select-none sm:mt-5" aria-label="Keyboard">
          {ROWS.map((row, i) => (
            <div key={i} className="flex justify-center gap-1">
              {row.map((k) => {
                const m = keys[k];
                const wide = k === "enter" || k === "back";
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => press(k)}
                    disabled={busy}
                    aria-label={k === "back" ? "Delete" : k === "enter" ? "Enter" : k}
                    className={`flex h-11 items-center sm:h-12 justify-center rounded-md font-mono text-sm font-bold uppercase transition active:scale-95 ${
                      wide ? "min-w-[3.6rem] px-2 text-[11px]" : "w-[9%] max-w-[2.6rem]"
                    } ${m ? TILE[m] : "bg-surface2 text-dark hover:bg-border"}`}
                  >
                    {k === "back" ? <Delete className="h-5 w-5" /> : k === "enter" ? "Enter" : k}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {done && (
        <Result won={res.won} score={res.score} share={share}>
          The word was <span className="font-mono font-bold uppercase text-dark">{view.answer}</span>
          {res.won ? ` · ${rows.length} of ${view.maxGuesses} guesses` : ""}
        </Result>
      )}
    </div>
  );
}
