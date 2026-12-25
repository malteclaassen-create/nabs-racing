import { PAGE_TRANSITIONS } from "./settings.js";

// A member's own settings (the menu under their name). Stored on their
// account as JSON, so they follow them to every device they sign in on.
// Anything not set uses the default.
export const MEMBER_DEFAULTS = {
  pageTransition: null, // null = the site's (Settings)
  backgroundRain: "moving", // "moving", "still" or "off"
  motion: "full", // "full" or "calm" (no animated entrances)
  clock: "24h", // "24h" or "12h"
  homeSeries: null, // a series slug the site opens on; null = the last one looked at
};

const CHOICES = {
  pageTransition: [null, ...PAGE_TRANSITIONS],
  backgroundRain: ["moving", "still", "off"],
  motion: ["full", "calm"],
  clock: ["24h", "12h"],
};

// The stored text -> the settings, with defaults for anything missing or broken.
export function readPrefs(text) {
  let stored = {};
  try {
    stored = JSON.parse(text || "{}") || {};
  } catch {
    // a broken row falls back to the defaults
  }
  return { ...MEMBER_DEFAULTS, ...cleanPrefs(stored).prefs };
}

// Checks what the member sends: the values that are allowed, and an error
// for the first one that isn't. Unknown keys are dropped.
export function cleanPrefs(input) {
  const prefs = {};
  let error;
  for (const [key, value] of Object.entries(input || {})) {
    if (key in CHOICES) {
      if (CHOICES[key].includes(value)) prefs[key] = value;
      else error ??= `Unknown value for ${key}.`;
    } else if (key === "homeSeries") {
      if (value === null || /^[a-z0-9-]{1,80}$/.test(String(value))) prefs[key] = value;
      else error ??= "Unknown series.";
    }
  }
  return error ? { prefs, error } : { prefs };
}
