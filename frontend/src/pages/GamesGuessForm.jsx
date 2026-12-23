import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Notice } from "../components/ui.jsx";
import Flag from "../components/Flag.jsx";
import { matchNames } from "./gamesPage.mjs";

// A text field with the matching names under it. Picking a name only fills the
// field, the button sends it: a slip of the thumb should not cost a guess.
// With `quick` it is sent at once, for a game against the clock.
export default function GuessForm({ options, guessed, placeholder, onGuess, quick = false }) {
  const [text, setText] = useState("");
  const [picked, setPicked] = useState(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const input = useRef(null);
  useEffect(() => {
    if (quick) input.current?.focus();
  }, [quick]);
  const listId = useId();
  const matches = useMemo(
    () => (picked ? [] : matchNames(options, text).filter((o) => !guessed.has(o.id)).slice(0, 8)),
    [options, text, picked, guessed]
  );
  const show = open && matches.length > 0;

  const pick = (o) => {
    if (quick) return send(o);
    setPicked(o);
    setText(o.name);
    setOpen(false);
    input.current?.focus();
  };
  const submit = (e) => {
    e.preventDefault();
    if (picked) send(picked);
  };
  const send = async (o) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onGuess(o.id);
      setText("");
      setPicked(null);
      setActive(0);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const onKeyDown = (e) => {
    if (e.key === "Escape") setOpen(false);
    // The first Enter picks the name, the next one sends it. Done here because
    // a form whose button is disabled ignores Enter.
    if (e.key === "Enter" && !picked) {
      e.preventDefault();
      if (matches.length) pick(matches[Math.min(active, matches.length - 1)]);
      return;
    }
    if (!show || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    e.preventDefault();
    setActive((a) => (a + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <input
            ref={input}
            // 16px on phones, or iOS zooms the page in on focus.
            className="input h-11 text-base sm:text-sm"
            value={text}
            placeholder={placeholder}
            aria-label={placeholder}
            role="combobox"
            aria-expanded={show}
            aria-controls={listId}
            aria-activedescendant={show ? `${listId}-${active}` : undefined}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => {
              setText(e.target.value);
              setPicked(null);
              setActive(0);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={onKeyDown}
          />
          {show && (
            <ul id={listId} role="listbox" className="over-snow absolute inset-x-0 top-full z-dropdown mt-1 max-h-72 overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-lift">
              {matches.map((o, i) => (
                <li
                  key={o.id}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  // Keeps the field focused, so the blur does not close the
                  // list before the click arrives.
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => setActive(i)}
                  onClick={() => pick(o)}
                  className={`flex min-h-[40px] cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-semibold text-dark ${i === active ? "bg-surface2" : ""}`}
                >
                  <Flag code={o.country} />
                  <span className="min-w-0 truncate">{o.name}</span>
                  <span className="ml-auto max-w-[45%] shrink-0 truncate text-xs font-normal text-light">{o.team || o.countryName}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        {!quick && (
          <button type="submit" className="btn-primary h-11 shrink-0 px-5" disabled={!picked || busy}>
            Guess
          </button>
        )}
      </div>
      {error && <Notice kind="error">{error}</Notice>}
    </form>
  );
}
