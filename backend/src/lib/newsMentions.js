// ---------------------------------------------------------------------------
// Who an article names. The page turns driver names in the text into links
// (frontend components/newsText.mjs, linkDriverNames); this is the same rule
// for the bell: a driver named in a freshly published article gets a personal
// note (routes/news.js, notifyMentions).
//
// A name counts where it stands as a whole word. Capitals are free ("TAKODA"
// finds Takoda) as long as the word has one or is spelled exactly like the
// name, so a driver called Will is not named by every "will" in a sentence.
// Where two names overlap, the longer one is the one meant ("Max Power" does
// not also name Max).
// ---------------------------------------------------------------------------

const WORD_CHAR = "[\\p{L}\\p{N}_]";

// `entries` is [{ name, ... }]. Returns the entries the text names, each once,
// in the order they first appear.
export function mentionedIn(text, entries) {
  const src = String(text || "");
  const byKey = new Map();
  for (const e of entries || []) {
    const name = String(e?.name || "").trim();
    if (name.length < 2) continue;
    if (!byKey.has(name.toLowerCase())) byKey.set(name.toLowerCase(), { ...e, name });
  }
  if (!src || !byKey.size) return [];
  const names = [...byKey.values()].map((e) => e.name).sort((a, b) => b.length - a.length);
  // Only what means something outside a character class: with the u flag an
  // escaped "-" or "/" is an error, and names like "SDH-M" are common.
  const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  let re;
  try {
    re = new RegExp(`(?<!${WORD_CHAR})(?:${escaped.join("|")})(?!${WORD_CHAR})`, "giu");
  } catch {
    return [];
  }
  const found = new Map();
  for (const m of src.matchAll(re)) {
    const key = m[0].toLowerCase();
    const hit = byKey.get(key);
    if (!hit || found.has(key)) continue;
    if (m[0] === hit.name || m[0] !== key) found.set(key, hit);
  }
  return [...found.values()];
}
