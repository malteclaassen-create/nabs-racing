import { useSyncExternalStore } from "react";
import { api } from "./api.js";

// The visitor's own settings (the menu under a member's name). A signed-in
// member's come from their account; they are also kept in the browser so the
// site starts with them before the account has loaded.
export const PREF_DEFAULTS = {
  pageTransition: null, // null = the site's
  backgroundRain: "moving", // "moving", "still", "off"
  motion: "full", // "full", "calm"
  clock: "24h", // "24h", "12h"
  homeSeries: null, // a series slug, or null for the last one looked at
};

const KEY = "rr.prefs";
const listeners = new Set();

let prefs = (() => {
  try {
    return { ...PREF_DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
  } catch {
    return { ...PREF_DEFAULTS };
  }
})();

// The background rain and the animations go by classes on the page itself.
function applyToPage() {
  const root = document.documentElement;
  root.classList.toggle("rain-still", prefs.backgroundRain === "still");
  root.classList.toggle("rain-off", prefs.backgroundRain === "off");
  root.classList.toggle("calm", prefs.motion === "calm");
}
applyToPage();

function setLocal(next) {
  prefs = { ...PREF_DEFAULTS, ...next };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // not kept: the next visit starts with the defaults
  }
  applyToPage();
  listeners.forEach((fn) => fn());
}

export const getPrefs = () => prefs;

export function subscribePrefs(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function usePrefs() {
  return useSyncExternalStore(subscribePrefs, getPrefs);
}

// From the account, when a member signs in (or the page loads signed in).
export function loadPrefs(fromAccount) {
  setLocal(fromAccount || PREF_DEFAULTS);
}

// Signed out: back to the defaults.
export function resetPrefs() {
  setLocal(PREF_DEFAULTS);
}

// A change in the menu: shown at once, then saved to the account; put back
// if the save fails.
export async function changePref(key, value) {
  const before = prefs;
  setLocal({ ...prefs, [key]: value });
  try {
    await api.put("/me/prefs", { [key]: value });
  } catch (err) {
    setLocal(before);
    throw err;
  }
}
