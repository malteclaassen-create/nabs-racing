import { useEffect, useState } from "react";
import { isWinterTime } from "../utils/winter.mjs";

// The winter look (snow and the frosted menu bar), switched in Settings.
//   on  -> shown in the winter weeks (see utils/winter.mjs)
//   off -> never
// Kept in this browser like the other look settings. While it shows, <html>
// carries a `winter` class; the frost in index.css hangs off that.
const KEY = "nabs_winter";

function initial() {
  try {
    return localStorage.getItem(KEY) === "off" ? "off" : "on";
  } catch {
    return "on";
  }
}

let current = initial();
const listeners = new Set();

function apply(mode) {
  document.documentElement.classList.toggle("winter", mode === "on" && isWinterTime());
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    /* private mode: the choice lasts until the tab closes */
  }
}
apply(current);

function setMode(mode) {
  current = mode === "off" ? "off" : "on";
  apply(current);
  listeners.forEach((notify) => notify(current));
}

export function useWinter() {
  const [mode, setLocal] = useState(current);

  useEffect(() => {
    setLocal(current);
    listeners.add(setLocal);
    return () => listeners.delete(setLocal);
  }, []);

  return {
    mode,
    // Whether it is the time of year at all: outside it Settings hides the switch.
    season: isWinterTime(),
    shown: mode === "on" && isWinterTime(),
    setMode,
  };
}
