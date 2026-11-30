// ---------------------------------------------------------------------------
// The news articles' text format: a small, safe slice of Markdown.
//
//   ## Heading / ### Smaller heading
//     (an article with two or more ## headings gets a row of buttons at its
//      top, one per heading, that jump to that section: newsSections)
//   [jump: Button name]   on its own line: a button of the writer's own at
//     the top that jumps to this place. With any of these in the text, the
//     row holds these alone and the headings get no buttons.
//   [jump buttons]   on its own line: the row of buttons goes here instead of
//     at the top (it can be put in more than once).
//   **bold**, *italic*, [a link](https://… or /a/page/here)
//   - a list / 1. a numbered list
//   > a quote
//   ![a caption](https://… or /api/uploads/…)   a picture on its own line
//   A driver's name anywhere in the text becomes a link to their page by
//   itself (linkDriverNames), the writer types nothing extra.
//
// parseNewsText turns the text into plain blocks the page draws itself
// (components/NewsBody.jsx). Nothing is ever handed to the browser as HTML, so
// whatever a writer types stays text; addresses that are not a web address or
// a path on this site are dropped and their words kept.
// ---------------------------------------------------------------------------

export function safeHref(raw) {
  const url = String(raw || "").trim();
  if (/^https?:\/\/[^\s"'<>]+$/i.test(url)) return url;
  if (/^\/(?!\/)[^\s"'<>]*$/.test(url)) return url;
  return null;
}

export function safeImageSrc(raw) {
  const url = String(raw || "").trim();
  if (/^https:\/\/[^\s"'<>]+$/i.test(url)) return url;
  if (/^\/api\/uploads\/[A-Za-z0-9/_.-]+$/.test(url) && !url.includes("..")) return url;
  return null;
}

// Inline runs of one line or paragraph: [{ t: "text" | "b" | "i" | "a", … }].
export function parseInline(text) {
  const out = [];
  const re = /\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|_([^_\s][^_]*)_|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m;
  const push = (node) => {
    const prev = out[out.length - 1];
    if (node.t === "text" && prev?.t === "text") prev.v += node.v;
    else out.push(node);
  };
  while ((m = re.exec(text))) {
    if (m.index > last) push({ t: "text", v: text.slice(last, m.index) });
    if (m[1] != null) push({ t: "b", v: m[1] });
    else if (m[2] != null) push({ t: "i", v: m[2] });
    else if (m[3] != null) push({ t: "i", v: m[3] });
    else {
      const href = safeHref(m[5]);
      push(href ? { t: "a", v: m[4], href } : { t: "text", v: m[4] });
    }
    last = re.lastIndex;
  }
  if (last < text.length) push({ t: "text", v: text.slice(last) });
  return out;
}

const JUMP_LINE = /^\[jump:\s*([^\]]+?)\s*\]$/i;
const MENU_LINE = /^\[jump buttons\]$/i;
const IMAGE_LINE = /^!\[([^\]]*)\]\(([^)\s]+)\)$/;

// Blocks: { type: "h2" | "h3" | "p" | "quote" | "ul" | "ol" | "img" | "jump" | "menu", … }.
// A jump block draws nothing itself: it names a button and marks the place.
// A menu block is where the row of buttons goes.
// Paragraph and quote lines keep their line breaks as `lines`.
export function parseNewsText(src) {
  const lines = String(src || "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let para = null;
  const close = () => {
    para = null;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const t = line.trim();
    if (!t) {
      close();
      continue;
    }
    let m;
    if ((m = t.match(/^(#{2,3})\s+(.*)$/))) {
      close();
      blocks.push({ type: m[1].length === 2 ? "h2" : "h3", inline: parseInline(m[2]) });
    } else if (MENU_LINE.test(t)) {
      close();
      blocks.push({ type: "menu" });
    } else if ((m = t.match(JUMP_LINE))) {
      close();
      blocks.push({ type: "jump", title: m[1] });
    } else if ((m = t.match(IMAGE_LINE))) {
      close();
      const src2 = safeImageSrc(m[2]);
      if (src2) blocks.push({ type: "img", src: src2, alt: m[1] });
    } else if ((m = t.match(/^>\s?(.*)$/))) {
      const prev = blocks[blocks.length - 1];
      if (para && prev?.type === "quote") prev.lines.push(parseInline(m[1]));
      else {
        blocks.push({ type: "quote", lines: [parseInline(m[1])] });
        para = true;
      }
    } else if ((m = t.match(/^[-*]\s+(.*)$/)) || (m = t.match(/^\d+[.)]\s+(.*)$/))) {
      const type = /^\d/.test(t) ? "ol" : "ul";
      const prev = blocks[blocks.length - 1];
      if (para && prev?.type === type) prev.items.push(parseInline(m[1]));
      else {
        blocks.push({ type, items: [parseInline(m[1])] });
        para = true;
      }
    } else {
      const prev = blocks[blocks.length - 1];
      if (para && prev?.type === "p") prev.lines.push(parseInline(t));
      else {
        blocks.push({ type: "p", lines: [parseInline(t)] });
        para = true;
      }
    }
  }
  return blocks;
}

// The sections a reader can jump to, as { index, title }, where index is the
// place in `blocks` of the block to scroll to. The writer's own [jump: …]
// lines if there are any, each pointing at the block after it. Otherwise every
// ## heading, and then only from two up, since one button to the only section
// is no help.
export function newsSections(blocks) {
  const own = [];
  blocks.forEach((b, i) => {
    if (b.type !== "jump") return;
    let index = i + 1;
    while (blocks[index]?.type === "jump" || blocks[index]?.type === "menu") index++;
    if (index < blocks.length) own.push({ index, title: b.title });
  });
  if (blocks.some((b) => b.type === "jump")) return own;
  const out = [];
  blocks.forEach((b, index) => {
    if (b.type !== "h2") return;
    const title = b.inline.map((r) => r.v).join("").trim();
    if (title) out.push({ index, title });
  });
  return out.length >= 2 ? out : [];
}

// --- driver names ------------------------------------------------------------

const WORD_CHAR = "[\\p{L}\\p{N}_]";

// Turns driver names in the text into links to their pages. `drivers` is
// [{ name, href }]. A name counts where it stands as a whole word, in plain,
// bold or italic text, never inside a link the writer made or in a heading.
// Capitals are free ("TAKODA" finds Takoda, "13BOT" finds 13bot) as long as
// the word has one or is spelled exactly like the name, so a driver called
// Will does not claim every "will" in a sentence. The longest name wins where two overlap.
// A found name becomes a run { t: "driver", v, href, w } where w is "b" or
// "i" when it stood in bold or italic.
export function linkDriverNames(blocks, drivers) {
  const byKey = new Map();
  for (const d of drivers || []) {
    const name = String(d?.name || "").trim();
    const href = safeHref(d?.href);
    if (name.length < 2 || !href || !href.startsWith("/")) continue;
    if (!byKey.has(name.toLowerCase())) byKey.set(name.toLowerCase(), { name, href });
  }
  if (!byKey.size) return blocks;
  const names = [...byKey.values()].map((d) => d.name).sort((a, b) => b.length - a.length);
  // Only what means something outside a character class: with the u flag an
  // escaped "-" or "/" is an error, and names like "SDH-M" are common. Should
  // a name still break the pattern, the article shows without the links.
  const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  let re;
  try {
    re = new RegExp(`(?<!${WORD_CHAR})(?:${escaped.join("|")})(?!${WORD_CHAR})`, "giu");
  } catch {
    return blocks;
  }
  const hasCapital = (s) => s !== s.toLowerCase();

  const split = (run) => {
    if (run.t !== "text" && run.t !== "b" && run.t !== "i") return [run];
    const out = [];
    const w = run.t === "text" ? undefined : run.t;
    let last = 0;
    for (const m of run.v.matchAll(re)) {
      const hit = byKey.get(m[0].toLowerCase());
      if (!hit || !(m[0] === hit.name || hasCapital(m[0]))) continue;
      if (m.index > last) out.push({ ...run, v: run.v.slice(last, m.index) });
      out.push(w ? { t: "driver", v: m[0], href: hit.href, w } : { t: "driver", v: m[0], href: hit.href });
      last = m.index + m[0].length;
    }
    if (!out.length) return [run];
    if (last < run.v.length) out.push({ ...run, v: run.v.slice(last) });
    return out;
  };
  const runs = (list) => list.flatMap(split);

  return blocks.map((b) => {
    if (b.type === "p" || b.type === "quote") return { ...b, lines: b.lines.map(runs) };
    if (b.type === "ul" || b.type === "ol") return { ...b, items: b.items.map(runs) };
    return b;
  });
}
