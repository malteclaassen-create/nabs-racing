import { Check, X } from "lucide-react";
import { useGame } from "./useGame.js";
import { Picker, Result, MoveError } from "./common.jsx";
import { Skeleton, ErrorBox } from "../ui.jsx";

// The layout both guessing games share: the clues opened so far, the guesses
// made, the search box, and the result at the end. `renderClue` draws one
// clue; `optionId` is how an option is named in a move.
export default function GuessGame({ game, gameKey, renderClue, optionId, placeholder, optionExtra, answerLabel, shareLabel, onDone }) {
  const { res, view, loadError, moveError, busy, send, reload } = useGame(game, gameKey, { onDone });
  if (loadError) return <ErrorBox message={loadError.message} onRetry={reload} />;
  if (!view) return <Skeleton className="mx-auto h-80 max-w-xl" />;

  const left = view.maxGuesses - view.guesses.length;
  const share =
    res.done &&
    `${shareLabel} ${res.won ? view.guesses.length : "X"}/${view.maxGuesses}\n${view.guesses.map((g) => (g.right ? "🟩" : "🟥")).join("")}`;

  return (
    <div className="mx-auto max-w-xl">
      <ol className="space-y-2">{view.clues.map((c, i) => renderClue(c, i))}</ol>
      {!res.done && view.clues.length < view.totalClues && (
        <p className="mt-2 text-center text-xs text-light">
          {view.totalClues - view.clues.length} more {view.totalClues - view.clues.length === 1 ? "clue" : "clues"} behind wrong guesses
        </p>
      )}

      {view.guesses.length > 0 && (
        <ul className="mt-4 flex flex-wrap gap-2" aria-label="Your guesses">
          {view.guesses.map((g, i) => (
            <li
              key={i}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${
                g.right ? "border-ok bg-ok/15 text-dark" : "border-bad/40 bg-bad/10 text-medium line-through decoration-bad/60"
              }`}
            >
              {g.right ? <Check className="h-3.5 w-3.5 text-ok" /> : <X className="h-3.5 w-3.5 text-bad" />}
              {optionExtra?.(g)}
              {g.name}
            </li>
          ))}
        </ul>
      )}

      {!res.done && (
        <div className="mt-4">
          <Picker
            options={view.options}
            exclude={view.guesses.map((g) => optionId(g))}
            onPick={(o) => send({ guess: optionId(o) })}
            placeholder={placeholder}
            disabled={busy}
            extra={optionExtra}
          />
          <p className="mt-2 text-xs text-light">
            {left} {left === 1 ? "guess" : "guesses"} left
          </p>
          <MoveError message={moveError} />
        </div>
      )}

      {res.done && (
        <Result won={res.won} score={res.score} share={share}>
          {answerLabel(view.answer)}
          {res.won ? ` · guess ${view.guesses.length} of ${view.maxGuesses}` : ""}
        </Result>
      )}
    </div>
  );
}
