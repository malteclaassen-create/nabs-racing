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
//   ![a caption](…){small left}   the same, smaller and to one side: small,
//     medium, large or full, and left, center or right; or any width and
//     place as numbers, {55% x30}, which is what dragging in the editor writes
//   ![a caption](…){small left wrap}   the writing after it flows beside it
//   Pictures one after the other with nothing written between them stand
//   side by side while their widths fit one line (two at 50%, three at 30%).
//   A driver's name anywhere in the text becomes a link to their page by
//   itself (linkDriverNames), the writer types nothing extra. The desk has a
//   switch per article that turns these links off (the article's linkDrivers).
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
const IMAGE_LINE = /^!\[([^\]]*)\]\(([^)\s]+)\)(?:\s*\{([^}]*)\})?$/;

// How a picture sits in the article, written in braces after it:
//   ![caption](address){small left}
// Sizes are a share of the text column, positions say which side it stands
// on. Nothing in braces is the picture as it always was: full width. Every
// picture wears the site's frame in the league's colour; {noframe} takes it
// off for that one picture.
//
// The words are shorthands for numbers the editor's mouse can set freely:
// a width in percent of the text column ({55%}), and where the picture stands
// in the room left beside it, from x0 (hard left) to x100 (hard right).
export const PICTURE_SIZES = { small: 40, medium: 60, large: 80, full: 100 };
export const PICTURE_SIDES = { left: 0, center: 50, right: 100 };
export const PICTURE_MIN_WIDTH = 15;

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(n))));

function pictureOptions(raw) {
  const words = String(raw || "").toLowerCase().split(/[\s,]+/).filter(Boolean);
  let width = 100;
  let x = 50;
  for (const w of words) {
    let m;
    if (w in PICTURE_SIZES) width = PICTURE_SIZES[w];
    else if (w in PICTURE_SIDES) x = PICTURE_SIDES[w];
    else if (w === "centre") x = 50;
    else if ((m = w.match(/^(\d{1,3})%$/))) width = clamp(m[1], PICTURE_MIN_WIDTH, 100);
    else if ((m = w.match(/^x(\d{1,3})$/))) x = clamp(m[1], 0, 100);
  }
  // Text beside a picture needs a side: the picture goes hard left or right.
  const wrap = width < 100 && words.includes("wrap");
  const side = x <= 50 ? 0 : 100;
  return { width, x: width === 100 ? 50 : wrap ? side : x, frame: !words.includes("noframe"), wrap };
}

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
      if (src2) {
        // Only what differs from the plain picture is written on the block.
        const { width, x, frame, wrap } = pictureOptions(m[3]);
        const block = { type: "img", src: src2, alt: m[1] };
        if (width !== 100) block.width = width;
        if (x !== 50) block.x = x;
        if (!frame) block.frame = false;
        if (wrap) block.wrap = true;
        blocks.push(block);
      }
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
  return rowsOfPictures(blocks);
}

// Pictures that follow one another with no writing between them stand side by
// side as long as their widths fit one line together (two at 50%, three at
// 30%, …): { type: "row", items: [picture blocks] }. A picture with text
// flowing beside it is never part of a row.
export const fitsOneRow = (widths) => widths.length > 1 && widths.reduce((a, w) => a + w, 0) <= 100;

function rowsOfPictures(blocks) {
  const out = [];
  let run = [];
  const close = () => {
    if (run.length > 1) out.push({ type: "row", items: run });
    else out.push(...run);
    run = [];
  };
  for (const b of blocks) {
    const joins = b.type === "img" && !b.wrap && (b.width ?? 100) < 100;
    if (joins && (run.length === 0 || fitsOneRow([...run, b].map((p) => p.width)))) run.push(b);
    else {
      close();
      if (joins) run.push(b);
      else out.push(b);
    }
  }
  close();
  return out;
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

// --- pictures in the editor --------------------------------------------------

// The pictures in a text, for the editor's controls: [{ line, src, alt, width,
// x, frame }], where `line` is the picture's line in the text.
export function newsPictures(text) {
  const out = [];
  String(text || "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .forEach((raw, line) => {
      const m = raw.trim().match(IMAGE_LINE);
      const src = m && safeImageSrc(m[2]);
      if (src) out.push({ line, src, alt: m[1], ...pictureOptions(m[3]) });
    });
  return out;
}

// The text with the picture on `line` rewritten: a new caption, size,
// position or frame (whatever `change` names). A full-width picture carries no braces,
// and its position says nothing, so the text stays as plain as it can.
export function setNewsPicture(text, line, change) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  const m = lines[line]?.trim().match(IMAGE_LINE);
  if (!m) return String(text || "");
  const now = pictureOptions(m[3]);
  const width = Number.isFinite(Number(change?.width)) && change?.width != null ? clamp(change.width, PICTURE_MIN_WIDTH, 100) : now.width;
  const wrap = width < 100 && (typeof change?.wrap === "boolean" ? change.wrap : now.wrap);
  let x = Number.isFinite(Number(change?.x)) && change?.x != null ? clamp(change.x, 0, 100) : now.x;
  if (wrap) x = x <= 50 ? 0 : 100;
  const alt = change?.alt != null ? String(change.alt).replace(/[[\]\n]/g, "") : m[1];
  const frame = typeof change?.frame === "boolean" ? change.frame : now.frame;
  // The shorthand word where the number has one, so the text reads easily.
  const nameOf = (table, n) => Object.keys(table).find((k) => table[k] === n);
  const words = [];
  if (width !== 100) words.push(nameOf(PICTURE_SIZES, width) || `${width}%`);
  if (width !== 100 && (x !== 50 || wrap)) words.push(nameOf(PICTURE_SIDES, x) || `x${x}`);
  if (wrap) words.push("wrap");
  if (!frame) words.push("noframe");
  lines[line] = `![${alt}](${m[2]})${words.length ? `{${words.join(" ")}}` : ""}`;
  return lines.join("\n");
}

// The editor shows a text as its writing with the pictures standing in it
// (components/NewsBodyEditor.jsx). For that the text is cut at its pictures:
// [{ type: "text", text }, { type: "img", line }, { type: "text", text }, …],
// always a piece of writing first, last and between any two pictures (empty if
// there is none), so there is a place to type everywhere.
const trimBlankLines = (s) => String(s || "").replace(/^(?:[ \t]*\n)+/, "").replace(/(?:\n[ \t]*)+$/, "");

export function splitNewsBody(text) {
  const segs = [];
  let cur = [];
  const flush = () => {
    segs.push({ type: "text", text: trimBlankLines(cur.join("\n")) });
    cur = [];
  };
  for (const raw of String(text || "").replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (newsPictures(line).length) {
      flush();
      segs.push({ type: "img", line });
    } else cur.push(raw);
  }
  flush();
  return segs;
}

// And back: the pieces as one text, every picture on a line of its own with
// an empty line around it.
export function joinNewsBody(segs) {
  return (segs || [])
    .map((s) => (s.type === "img" ? s.line : s.text?.trim() ? trimBlankLines(s.text) : ""))
    .filter((part) => part !== "")
    .join("\n\n");
}

// --- moving pictures in the editor -------------------------------------------

const pictureOfSeg = (s) => (s?.type === "img" ? newsPictures(s.line)[0] : null);

// Which of the editor's pictures stand side by side: runs of pictures with
// nothing written between them, as long as they fit one line (the article's
// own rule, rowsOfPictures). Each row is the places of its pictures in `segs`.
export function pictureRowsOfSegs(segs) {
  const rows = [];
  const joins = (p) => !!p && !p.wrap && p.width < 100;
  for (let i = 0; i < segs.length; i++) {
    if (!joins(pictureOfSeg(segs[i]))) continue;
    const row = [i];
    for (;;) {
      const last = row[row.length - 1];
      if (segs[last + 1]?.text?.trim() || !joins(pictureOfSeg(segs[last + 2]))) break;
      if (!fitsOneRow([...row, last + 2].map((j) => pictureOfSeg(segs[j]).width))) break;
      row.push(last + 2);
    }
    if (row.length > 1) {
      rows.push(row);
      i = row[row.length - 1];
    }
  }
  return rows;
}

// The pieces without the picture at `i`: the writing above and below it
// becomes one piece. Every other piece stays the very same object.
export function removePictureSeg(segs, i) {
  if (segs[i]?.type !== "img") return segs;
  const joined = [segs[i - 1]?.text, segs[i + 1]?.text].filter((t) => t?.trim()).join("\n\n");
  return [...segs.slice(0, i - 1), { type: "text", text: joined }, ...segs.slice(i + 2)];
}

// The picture at `from` goes to stand beside the picture at `to`, on its left
// ("before") or right ("after"), joining the row that one is in. If they are
// too wide to share a line, everybody in the row gets an equal share of it.
export function movePictureBeside(segs, from, to, side) {
  if (from === to || segs[from]?.type !== "img" || segs[to]?.type !== "img") return segs;
  const target = segs[to];
  const row = pictureRowsOfSegs(segs).find((r) => r.includes(to)) || [to];
  const mates = new Set(row.filter((k) => k !== from).map((k) => segs[k]));
  const moved = { type: "img", line: setNewsPicture(segs[from].line, 0, { wrap: false, x: 50 }) };
  let next = removePictureSeg(segs, from);
  const at = next.indexOf(target);
  const gap = { type: "text", text: "" };
  next = side === "before" ? [...next.slice(0, at), moved, gap, ...next.slice(at)] : [...next.slice(0, at + 1), gap, moved, ...next.slice(at + 1)];
  const members = next.filter((s) => s === moved || mates.has(s));
  const tooWide = members.reduce((sum, s) => sum + pictureOfSeg(s).width, 0) > 100;
  const share = Math.floor(100 / members.length);
  return next.map((s) =>
    members.includes(s) ? { type: "img", line: setNewsPicture(s.line, 0, tooWide ? { width: share, wrap: false, x: 50 } : { wrap: false, x: 50 }) } : s
  );
}

// The picture at `from` goes into the writing at `textIndex`, which is cut in
// two at `offset` (a place between two paragraphs, paragraphGaps).
export function movePictureToGap(segs, from, textIndex, offset) {
  const t = segs[textIndex];
  const moved = segs[from];
  if (t?.type !== "text" || moved?.type !== "img") return segs;
  const before = t.text.slice(0, offset).replace(/\s*$/, "");
  const after = t.text.slice(offset).replace(/^\s*/, "");
  // Dropped right where it already stands.
  if ((textIndex === from - 1 && !after.trim()) || (textIndex === from + 1 && !before.trim())) return segs;
  const next = [...segs.slice(0, textIndex), { type: "text", text: before }, { type: "img", line: moved.line }, { type: "text", text: after }, ...segs.slice(textIndex + 1)];
  return removePictureSeg(next, next.indexOf(moved));
}

// The places in a piece of writing where a picture can be dropped: above its
// first paragraph, between any two paragraphs, under its last. `offset` is
// where the text is cut, `mark` the character the editor measures to find the
// place on screen, `kind` which of the three it is ("only" for an empty piece).
export function paragraphGaps(text) {
  const src = String(text || "");
  if (!src.trim()) return [{ offset: 0, mark: 0, kind: "only" }];
  const gaps = [{ offset: 0, mark: 0, kind: "start" }];
  for (const m of src.matchAll(/\n(?:[ \t]*\n)+/g)) {
    const offset = m.index + m[0].length;
    if (m.index > 0 && offset < src.length) gaps.push({ offset, mark: m.index + 1, kind: "between" });
  }
  gaps.push({ offset: src.length, mark: src.length, kind: "end" });
  return gaps;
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
