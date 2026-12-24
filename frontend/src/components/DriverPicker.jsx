import { useId, useMemo, useRef, useState } from "react";
import { matchDrivers, rowPlace } from "./driverPick.mjs";

// Picks one driver out of the whole roster by typing part of the name. It was
// a plain select, which on a phone meant scrolling past everybody.
// `options` are entries of onePerPerson(); `first` (may be empty) are listed
// above them under "Might be". `value` is a driver id, "" for none.
export default function DriverPicker({ options, first = [], value, onChange, label, placeholder, className = "" }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef(null);
  const listId = useId();

  const all = useMemo(() => [...first.map((o) => ({ ...o, likely: true })), ...options], [first, options]);
  const picked = all.find((o) => o.id === value) || null;
  // With where they race, or two drivers of the same name look alike here.
  const pickedText = picked ? [picked.name, rowPlace(picked)].filter(Boolean).join(" · ") : "";
  const matches = useMemo(() => (open ? matchDrivers(all, text) : []), [open, all, text]);

  const start = () => {
    if (open) return;
    setText("");
    setActive(0);
    setOpen(true);
  };
  const pick = (o) => {
    onChange(o.id);
    setOpen(false);
  };
  const move = (i) => {
    setActive(i);
    list.current?.children[i]?.scrollIntoView({ block: "nearest" });
  };
  const onKeyDown = (e) => {
    if (e.key === "Escape" && open) {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      if (matches[active]) pick(matches[active]);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) start();
      else if (matches.length) move((active + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
    }
  };

  return (
    <div className={`relative ${className}`}>
      <input
        // 16px on phones, or iOS zooms the page in on focus.
        className="input w-full py-1.5 pr-8 text-base sm:text-sm"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && matches.length ? `${listId}-${active}` : undefined}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        placeholder={open && picked ? pickedText : placeholder}
        value={open ? text : pickedText}
        onChange={(e) => {
          setOpen(true);
          setText(e.target.value);
          setActive(0);
          list.current?.scrollTo(0, 0);
        }}
        onFocus={start}
        onClick={start}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      {picked && !open && (
        <button
          type="button"
          aria-label="Clear the picked driver"
          className="absolute right-1 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-light transition hover:text-dark"
          onClick={() => onChange("")}
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      )}
      {open && (
        <div className="over-snow absolute inset-x-0 top-full z-dropdown mt-1 rounded-xl border border-border bg-card p-1 shadow-lift">
          <ul ref={list} id={listId} role="listbox" aria-label={label} className="max-h-64 overflow-y-auto overscroll-contain">
            {matches.map((o, i) => (
              <li
                key={o.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={o.id === value}
                // Keeps the field focused, so the blur does not close the list
                // before the click arrives.
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setActive(i)}
                onClick={() => pick(o)}
                className={`cursor-pointer rounded-lg px-3 py-2 ${i === active ? "bg-surface2" : ""}`}
              >
                <span className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold text-dark">
                  <span className="min-w-0 break-words">{o.name}</span>
                  {o.likely && <span className="text-xs text-warn">Might be</span>}
                  {o.preEnteredId && <span className="text-xs font-normal text-light">replaces typed ID</span>}
                </span>
                {(o.rows || [o]).map((r) => (
                  <span key={r.id} className="block text-xs text-light">{rowPlace(r)}</span>
                ))}
              </li>
            ))}
          </ul>
          {!matches.length && <p className="px-3 py-2 text-sm text-light">No driver without a login by that name</p>}
        </div>
      )}
    </div>
  );
}
