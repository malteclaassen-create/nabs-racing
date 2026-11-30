import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { MoveDiagonal2, Trash2 } from "lucide-react";
import { NewsPicture, PictureRow } from "./NewsBody.jsx";
import { PICTURE_MIN_WIDTH, fitsOneRow, joinNewsBody, newsPictures, setNewsPicture, splitNewsBody } from "./newsText.mjs";

// The news desk's writing field. It reads like one text box, but the pictures
// stand in it where they will stand in the article, at their real size, and
// are worked right there: drag a picture sideways, drag its pink corner to
// make it bigger or smaller, type the caption under it, switch its frame, take
// it out. No picture address shows and nobody types braces: every change
// rewrites that picture's line in the article text (newsText.mjs) behind it.
//
// Two pictures put in one after the other, with nothing written between them,
// jump side by side as soon as they are small enough to fit one line together
// (two at half the width, three at a third), exactly as the article will show
// them. "Text beside" on a picture lets the writing after it flow next to it
// in the article; the Preview tab shows how that reads.
//
// The text is cut at its pictures (splitNewsBody) into pieces of writing with
// a picture between each two. The pieces live here while somebody types, so a
// fresh empty line at the end of a piece is not tidied away under the cursor;
// what goes up to the page (`onChange`) is the tidy whole (joinNewsBody).
//
// Through its ref the desk puts things where the cursor last was:
// insertPicture(address) and insertJump().

// A piece of writing: a text box without a box of its own that is as tall as
// its words, so the pieces and pictures read as one page.
function Writing({ value, onChange, onCaret, areaRef, placeholder, last }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    // The words wrap differently when the field gets wider or narrower.
    let width = el.clientWidth;
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            if (el.clientWidth === width) return;
            width = el.clientWidth;
            fit();
          })
        : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [value]);
  const caret = (e) => onCaret(e.currentTarget.selectionStart);
  return (
    <textarea
      ref={(el) => {
        ref.current = el;
        areaRef(el);
      }}
      rows={1}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onSelect={caret}
      onKeyUp={caret}
      onClick={caret}
      onBlur={caret}
      placeholder={placeholder}
      aria-label="Article text"
      className={`block w-full resize-none overflow-hidden bg-transparent px-3 py-2 font-mono text-sm leading-relaxed text-dark placeholder:text-light focus:outline-none ${
        last ? "min-h-[6rem] flex-1" : ""
      }`}
    />
  );
}

// One picture, standing in the writing as it will in the article. Dragging
// the image slides it sideways through the room beside it (it catches at the
// left edge, the middle and the right edge); dragging the corner handle makes
// it wider or narrower. The handle sits on the corner that is free to move:
// bottom right, or bottom left once the picture stands in the right half.
// Touch works the same way, and an up or down swipe still scrolls the page.
// One of several side by side (`rowOf`) keeps its place in the row: there is
// only its size to change.
function Picture({ p, onChange, onRemove, rowOf = 0 }) {
  const stage = useRef(null);
  const drag = useRef(null);
  const inRow = rowOf > 1;
  const handleLeft = !inRow && p.x > 50;
  const movable = !inRow && p.width < 100;

  const start = (mode) => (e) => {
    if (e.button != null && e.button !== 0) return;
    // The room the picture can use is the row it stands in, not the padded
    // strip around it.
    const figure = stage.current?.querySelector("figure");
    const box = figure?.closest("[data-picture-row]")?.getBoundingClientRect();
    const fig = figure?.getBoundingClientRect();
    if (!box || !fig) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* a pointer the browser no longer knows: the drag still works while it stays over the picture */
    }
    drag.current = { mode, from: e.clientX, box: box.width, fig: fig.width, left: fig.left - box.left, x: p.x, handleLeft, inRow };
  };
  const move = (e) => {
    const d = drag.current;
    if (!d || !d.box) return;
    const dx = e.clientX - d.from;
    if (d.mode === "size") {
      // How far the free corner travels per percent of width depends on where
      // the picture stands, so the corner stays under the pointer.
      // A row stays in the middle, so its pictures grow to both sides.
      const reach = d.inRow ? 0.5 : d.handleLeft ? -(d.x / 100) : 1 - d.x / 100;
      let width = ((d.fig + dx / reach) / d.box) * 100;
      if (width > 97) width = 100;
      onChange({ width });
    } else {
      const room = d.box - d.fig;
      if (room < 4) return;
      let x = ((d.left + dx) / room) * 100;
      for (const stop of [0, 50, 100]) if (Math.abs(x - stop) < 3) x = stop;
      onChange({ x });
    }
  };
  const end = () => {
    drag.current = null;
  };
  const grab = (mode) => ({ onPointerDown: start(mode), onPointerMove: move, onPointerUp: end, onPointerCancel: end });
  // The buttons on the picture are pressed, not dragged.
  const press = { onPointerDown: (e) => e.stopPropagation() };
  const chip = "rounded-md px-2 py-1 text-[11px] font-bold leading-none transition";

  return (
    <div ref={stage} className={inRow ? "contents" : "px-3 py-2"}>
      <NewsPicture
        src={p.src}
        alt={p.alt}
        width={p.width}
        x={p.x}
        frame={p.frame}
        rowOf={rowOf}
        imageClassName={`select-none touch-pan-y ${movable ? "cursor-grab active:cursor-grabbing" : ""}`}
        imageProps={movable ? grab("move") : undefined}
        caption={
          <input
            value={p.alt}
            onChange={(e) => onChange({ alt: e.target.value })}
            placeholder="Add a caption…"
            aria-label="Picture caption"
            className="block w-full bg-transparent px-3 py-2 text-xs text-light placeholder:text-light/70 focus:text-dark focus:outline-none"
          />
        }
      >
        <div className="absolute right-2 top-2 flex max-w-[calc(100%-1rem)] flex-wrap items-center justify-end gap-1 rounded-lg bg-black/70 p-1" {...press}>
          <span className="px-1.5 font-mono text-[11px] font-bold text-white" aria-hidden="true">
            {p.width}%
          </span>
          <button
            type="button"
            aria-pressed={p.frame}
            title={p.frame ? "Take the frame off" : "Put the frame on"}
            onClick={() => onChange({ frame: !p.frame })}
            className={`${chip} ${p.frame ? "bg-brand text-ink" : "bg-white/15 text-white hover:bg-white/25"}`}
          >
            Frame
          </button>
          {movable && (
            <button
              type="button"
              aria-pressed={p.wrap}
              title={p.wrap ? "Text goes under this picture again" : "Let the text flow beside this picture (see Preview)"}
              onClick={() => onChange({ wrap: !p.wrap })}
              className={`${chip} ${p.wrap ? "bg-brand text-ink" : "bg-white/15 text-white hover:bg-white/25"}`}
            >
              Text beside
            </button>
          )}
          <button
            type="button"
            title="Take this picture out of the article"
            aria-label="Take this picture out of the article"
            onClick={onRemove}
            className={`${chip} bg-white/15 text-white hover:bg-white/25`}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
        <span
          {...grab("size")}
          role="slider"
          tabIndex={0}
          title="Drag to make the picture bigger or smaller"
          aria-label="Picture width"
          aria-valuemin={PICTURE_MIN_WIDTH}
          aria-valuemax={100}
          aria-valuenow={p.width}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowDown") onChange({ width: p.width - 5 });
            else if (e.key === "ArrowRight" || e.key === "ArrowUp") onChange({ width: p.width + 5 });
            else return;
            e.preventDefault();
          }}
          className={`absolute bottom-0 flex h-9 w-9 touch-none items-center justify-center bg-brand text-ink ${
            handleLeft ? "left-0 cursor-nesw-resize rounded-tr-lg" : "right-0 cursor-nwse-resize rounded-tl-lg"
          }`}
        >
          <MoveDiagonal2 className={`h-4 w-4 ${handleLeft ? "-scale-x-100" : ""}`} aria-hidden="true" />
        </span>
      </NewsPicture>
    </div>
  );
}

const NewsBodyEditor = forwardRef(function NewsBodyEditor({ value, onChange, placeholder = "Write the story…" }, ref) {
  const [segs, setSegs] = useState(() => splitNewsBody(value));
  // The text as this field last sent it up. Anything else arriving from the
  // page (the article loading, a generated report) is cut up afresh.
  const sent = useRef(value);
  const areas = useRef({});
  const caret = useRef(null); // { i, at }: the piece and place the cursor was last in

  useEffect(() => {
    if (value === sent.current) return;
    sent.current = value;
    setSegs(splitNewsBody(value));
    caret.current = null;
  }, [value]);

  const commit = (next) => {
    setSegs(next);
    const body = joinNewsBody(next);
    sent.current = body;
    onChange(body);
  };

  // Where to put something new: at the cursor's last place, else at the end.
  const place = () => {
    const c = caret.current;
    const i = c && segs[c.i]?.type === "text" ? c.i : segs.length - 1;
    const text = segs[i].text;
    const at = c && c.i === i ? Math.min(c.at, text.length) : text.length;
    return { i, before: text.slice(0, at).replace(/\s*$/, ""), after: text.slice(at).replace(/^\s*/, "") };
  };

  useImperativeHandle(ref, () => ({
    // A new picture where the cursor was, the writing around it split in two.
    insertPicture(url) {
      const { i, before, after } = place();
      commit([...segs.slice(0, i), { type: "text", text: before }, { type: "img", line: `![](${url})` }, { type: "text", text: after }, ...segs.slice(i + 1)]);
      // The next thing put in goes under this picture, not above it.
      caret.current = { i: i + 2, at: 0 };
    },
    // A [jump: …] line where the cursor was, with the button's name marked so
    // the writer can type over it.
    insertJump() {
      const { i, before, after } = place();
      const name = "Button name";
      const head = `${before}${before ? "\n\n" : ""}[jump: `;
      commit(segs.map((s, j) => (j === i ? { type: "text", text: `${head}${name}]${after ? "\n\n" : ""}${after}` } : s)));
      requestAnimationFrame(() => {
        const el = areas.current[i];
        el?.focus();
        el?.setSelectionRange(head.length, head.length + name.length);
      });
    },
  }));

  const setText = (i, text) => commit(segs.map((s, j) => (j === i ? { type: "text", text } : s)));
  const setPicture = (i, change) => commit(segs.map((s, j) => (j === i ? { type: "img", line: setNewsPicture(s.line, 0, change) } : s)));
  // Out goes the picture; the writing above and below it becomes one piece.
  const removePicture = (i) => {
    const joined = [segs[i - 1]?.text, segs[i + 1]?.text].filter((t) => t?.trim()).join("\n\n");
    commit([...segs.slice(0, i - 1), { type: "text", text: joined }, ...segs.slice(i + 2)]);
    caret.current = null;
  };

  // Which pictures stand side by side: runs of pictures with nothing written
  // between them, as long as they fit one line (the article's own rule,
  // newsText.mjs). `rows` has each row under its first picture; `inRowWith`
  // is everything else those rows swallow, the empty pieces between included.
  const rows = new Map();
  const inRowWith = new Set();
  const pictureAt = (i) => (segs[i]?.type === "img" ? newsPictures(segs[i].line)[0] : null);
  const joins = (p) => !!p && !p.wrap && p.width < 100;
  for (let i = 0; i < segs.length; i++) {
    if (!joins(pictureAt(i))) continue;
    const row = [i];
    while (!segs[row.at(-1) + 1]?.text?.trim() && joins(pictureAt(row.at(-1) + 2))) {
      const next = row.at(-1) + 2;
      if (!fitsOneRow([...row, next].map((j) => pictureAt(j).width))) break;
      row.push(next);
    }
    if (row.length > 1) {
      rows.set(row[0], row);
      for (let j = row[0] + 1; j <= row.at(-1); j++) inRowWith.add(j);
      i = row.at(-1);
    }
  }

  const lastIndex = segs.length - 1;
  return (
    <div
      className="flex min-h-[22rem] w-full cursor-text flex-col rounded-lg border border-border bg-card transition focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25"
      onClick={(e) => {
        // A click on the empty room under the last line goes to the last line.
        if (e.target === e.currentTarget) areas.current[lastIndex]?.focus();
      }}
    >
      {segs.map((s, i) => {
        if (inRowWith.has(i)) return null; // drawn with the row it belongs to
        if (s.type === "img") {
          const row = rows.get(i) || [i];
          const draw = (j) => {
            const p = newsPictures(segs[j].line)[0];
            return p ? <Picture key={j} p={p} rowOf={row.length} onChange={(change) => setPicture(j, change)} onRemove={() => removePicture(j)} /> : null;
          };
          if (row.length < 2) return draw(i);
          return (
            <div key={i} className="px-3 py-2">
              <PictureRow>{row.map(draw)}</PictureRow>
            </div>
          );
        }
        return (
          <Writing
            key={i}
            value={s.text}
            onChange={(text) => setText(i, text)}
            onCaret={(at) => {
              caret.current = { i, at };
            }}
            areaRef={(el) => {
              areas.current[i] = el;
            }}
            // An empty piece between two pictures still says it can be typed in.
            placeholder={segs.length === 1 ? placeholder : "Write here…"}
            last={i === lastIndex}
          />
        );
      })}
    </div>
  );
});

export default NewsBodyEditor;
