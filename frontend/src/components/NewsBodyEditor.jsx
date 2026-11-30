import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { MoveDiagonal2, Trash2 } from "lucide-react";
import { NewsPicture, PictureRow } from "./NewsBody.jsx";
import {
  PICTURE_MIN_WIDTH,
  joinNewsBody,
  movePictureBeside,
  movePictureToGap,
  newsPictures,
  paragraphGaps,
  pictureRowsOfSegs,
  removePictureSeg,
  setNewsPicture,
  splitNewsBody,
} from "./newsText.mjs";

// The news desk's writing field. It reads like one text box, but the pictures
// stand in it where they will stand in the article, at their real size, and
// are worked right there with the mouse:
//
//   * take a picture and drop it on the left or right half of another one:
//     the two stand side by side (a third can join them), each getting an
//     equal share of the line if they would not fit otherwise
//   * drop it between two paragraphs: it moves to that place in the text
//   * a picture standing alone that is narrower than the text slides sideways
//     while it is dragged along its own line
//   * the pink corner makes it bigger or smaller
//   * writing beside a picture: next to a picture that is narrower than the
//     text the empty room says "Write beside the picture". A click there (or
//     "Text beside" on the picture) moves the picture to its side and the
//     writing after it flows next to it, right here, as it will in the
//     article. That writing is typed in place (FlowWriting)
//   * the caption is typed under it; the little bar on it switches the frame
//     and "Text beside" and takes the picture out
//
// A pink bar or line shows where a dragged picture will land. No picture
// address shows and nobody types braces: every change rewrites the article
// text behind it (newsText.mjs).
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
        last ? "min-h-[6rem] grow" : ""
      }`}
    />
  );
}

// The piece of writing after a picture that has text beside it. A text box
// is a rectangle and cannot flow around anything, so this piece is a plain
// editable block instead: the picture floats in front of it and the words run
// beside the picture and on underneath it, as they will in the article. It
// holds text and nothing else; what is pasted in arrives as plain text.
function FlowWriting({ value, onChange, onCaret, areaRef, placeholder, last }) {
  const ref = useRef(null);
  // The block is the browser's while somebody types in it. It is only written
  // to when the text came from somewhere else, or the cursor would jump.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && el.innerText !== value) el.textContent = value;
  }, [value]);
  // Text only where the browser can do that itself, else an ordinary editable
  // block whose pastes are stripped to their words below.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.contentEditable = "plaintext-only";
    if (el.contentEditable !== "plaintext-only") el.contentEditable = "true";
  }, []);
  const read = (el) => {
    const text = el.innerText;
    // An emptied block keeps a stray line break; without it the hint returns.
    if (!text.trim() && el.firstChild) el.textContent = "";
    return text.trim() ? text : "";
  };
  return (
    <div
      ref={(el) => {
        ref.current = el;
        areaRef(el);
      }}
      role="textbox"
      aria-multiline="true"
      aria-label="Article text beside the picture"
      tabIndex={0}
      suppressContentEditableWarning
      data-placeholder={placeholder}
      onInput={(e) => {
        const text = read(e.currentTarget);
        onCaret(text.length);
        onChange(text);
      }}
      onFocus={(e) => onCaret(e.currentTarget.innerText.length)}
      onPaste={(e) => {
        if (e.currentTarget.contentEditable === "plaintext-only") return;
        e.preventDefault();
        document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
      }}
      className={`whitespace-pre-wrap break-words py-2 font-mono text-sm leading-relaxed text-dark focus:outline-none empty:before:pointer-events-none empty:before:text-light empty:before:content-[attr(data-placeholder)] ${
        last ? "min-h-[6rem]" : "min-h-[2.5rem]"
      }`}
    />
  );
}

// The same places for writing that flows beside a picture (FlowWriting). Its
// lines are real, so the browser is simply asked where each character stands.
function measureFlowGaps(el, text) {
  const rect = el.getBoundingClientRect();
  const gaps = paragraphGaps(text);
  const node = el.firstChild;
  if (gaps[0].kind === "only" || !node || node.nodeType !== 3) return [{ offset: 0, y: rect.top + Math.min(rect.height, 40) / 2 }];
  const line = parseFloat(getComputedStyle(el).lineHeight) || 22;
  const length = node.textContent.length;
  const topOf = (at) => {
    const range = document.createRange();
    const from = Math.min(Math.max(at, 0), Math.max(length - 1, 0));
    range.setStart(node, from);
    range.setEnd(node, Math.min(from + 1, length));
    const r = range.getClientRects()[0] || range.getBoundingClientRect();
    return r && r.height ? r.top : null;
  };
  return gaps.map((g) => {
    if (g.kind === "start") return { offset: g.offset, y: rect.top + 4 };
    if (g.kind === "end") return { offset: g.offset, y: rect.bottom - 4 };
    // The first character of the paragraph after the gap: the gap is just above it.
    const top = topOf(g.offset);
    return { offset: g.offset, y: top == null ? rect.top : top - line / 2 };
  });
}

// Where on the screen a picture could be dropped into a piece of writing: one
// place above its first paragraph, one between every two, one under its last
// (paragraphGaps). A text box does not say where its lines are, so the words
// are laid out once more in a hidden copy of it and the places read off there.
function measureGaps(el, text) {
  const gaps = paragraphGaps(text);
  const rect = el.getBoundingClientRect();
  if (gaps[0].kind === "only") return [{ offset: 0, y: rect.top + Math.min(rect.height, 40) / 2 }];
  const cs = getComputedStyle(el);
  const copy = document.createElement("div");
  Object.assign(copy.style, {
    position: "absolute",
    visibility: "hidden",
    left: "-9999px",
    top: "0",
    boxSizing: "border-box",
    width: `${el.clientWidth}px`,
    padding: cs.padding,
    fontFamily: cs.fontFamily,
    fontSize: cs.fontSize,
    fontWeight: cs.fontWeight,
    lineHeight: cs.lineHeight,
    letterSpacing: cs.letterSpacing,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  });
  const marks = [];
  let done = 0;
  for (const g of gaps) {
    copy.append(text.slice(done, g.mark));
    const mark = document.createElement("span");
    mark.textContent = "​";
    copy.append(mark);
    marks.push(mark);
    done = g.mark;
  }
  copy.append(text.slice(done));
  document.body.append(copy);
  const line = parseFloat(cs.lineHeight) || 22;
  const out = gaps.map((g, k) => {
    const top = rect.top + marks[k].offsetTop;
    // Between two paragraphs: the middle of the empty line. Otherwise just
    // above the first line or just under the last.
    return { offset: g.offset, y: g.kind === "between" ? top + line / 2 : g.kind === "start" ? top - 3 : top + line + 3 };
  });
  copy.remove();
  return out;
}

// One picture, standing in the writing as it will in the article. The image
// is what the mouse takes to move it (`onGrab`, the field above does the
// rest); the corner handle makes it wider or narrower. The handle sits on the
// corner that is free to move: bottom right, or bottom left once the picture
// stands in the right half. One of several side by side (`rowOf`) grows to
// both sides, as the row stays in the middle.
function Picture({ p, onChange, onRemove, onGrab, onBeside, stageRef, rowOf = 0, flows = false, dropSide = null, dragging = false }) {
  const stage = useRef(null);
  const drag = useRef(null);
  const inRow = rowOf > 1;
  const handleLeft = !inRow && p.x > 50;
  const besideable = !inRow && p.width < 100;

  const startSize = (e) => {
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
      /* a pointer the browser no longer knows: the drag still works while it stays over the handle */
    }
    drag.current = { from: e.clientX, box: box.width, fig: fig.width, x: p.x, handleLeft, inRow };
  };
  const moveSize = (e) => {
    const d = drag.current;
    if (!d || !d.box) return;
    // How far the free corner travels per percent of width depends on where
    // the picture stands, so the corner stays under the pointer.
    const reach = d.inRow ? 0.5 : d.handleLeft ? -(d.x / 100) : 1 - d.x / 100;
    let width = ((d.fig + (e.clientX - d.from) / reach) / d.box) * 100;
    if (width > 97) width = 100;
    onChange({ width });
  };
  const endSize = () => {
    drag.current = null;
  };
  // The buttons on the picture are pressed, not dragged.
  const press = { onPointerDown: (e) => e.stopPropagation() };
  const chip = "rounded-md px-2 py-1 text-[11px] font-bold leading-none transition";

  return (
    <div
      ref={(el) => {
        stage.current = el;
        stageRef(el);
      }}
      // Beside its text (`flows`) the picture floats in the block that holds
      // both, so, as in a row, it brings no box of its own.
      className={inRow || flows ? "contents" : "px-3 py-2"}
    >
      <NewsPicture
        src={p.src}
        alt={p.alt}
        width={p.width}
        x={p.x}
        frame={p.frame}
        wrap={flows}
        rowOf={rowOf}
        room={
          besideable && !flows ? (
            <button
              type="button"
              onClick={onBeside}
              className="m-2 flex min-h-[5rem] flex-1 items-center justify-center rounded-lg border border-dashed border-border px-3 text-center text-xs font-semibold text-light transition hover:border-brand/60 hover:text-dark"
            >
              Write beside the picture
            </button>
          ) : null
        }
        imageClassName={`select-none touch-pan-y cursor-grab active:cursor-grabbing transition-opacity ${dragging ? "opacity-50" : ""}`}
        imageProps={{ onPointerDown: (e) => onGrab(e, stage.current?.querySelector("figure")), title: "Drag to move this picture" }}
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
        {/* Where a dragged picture will land beside this one. */}
        {dropSide && (
          <span aria-hidden="true" className={`pointer-events-none absolute inset-y-0 w-2 bg-brand ${dropSide === "before" ? "left-0" : "right-0"}`} />
        )}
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
          {besideable && (
            <button
              type="button"
              aria-pressed={p.wrap}
              title={p.wrap ? "Text goes under this picture again" : "Write beside this picture"}
              onClick={() => (p.wrap ? onChange({ wrap: false }) : onBeside())}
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
          onPointerDown={startSize}
          onPointerMove={moveSize}
          onPointerUp={endSize}
          onPointerCancel={endSize}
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

const inside = (r, x, y) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

const NewsBodyEditor = forwardRef(function NewsBodyEditor({ value, onChange, placeholder = "Write the story…" }, ref) {
  const [segs, setSegs] = useState(() => splitNewsBody(value));
  // The text as this field last sent it up. Anything else arriving from the
  // page (the article loading, a generated report) is cut up afresh.
  const sent = useRef(value);
  const box = useRef(null);
  const areas = useRef({}); // the text boxes, by place in `segs`
  const stages = useRef({}); // the pictures, by place in `segs`
  const caret = useRef(null); // { i, at }: the piece and place the cursor was last in
  // A picture on its way somewhere: which one, where it would land (`drop`),
  // and the small copy of it that follows the pointer (`ghost`).
  const move = useRef(null);
  const [dragging, setDragging] = useState(null);
  const [drop, setDrop] = useState(null);
  const [ghost, setGhost] = useState(null);
  // The pointer's handlers outlive the render they were made in.
  const now = useRef({});

  useEffect(() => {
    if (value === sent.current) return;
    sent.current = value;
    setSegs(splitNewsBody(value));
    caret.current = null;
  }, [value]);

  const commit = (next) => {
    if (next === now.current.segs) return;
    now.current.segs = next;
    setSegs(next);
    const body = joinNewsBody(next);
    sent.current = body;
    onChange(body);
  };
  const setText = (i, text) => commit(now.current.segs.map((s, j) => (j === i ? { type: "text", text } : s)));
  const setPicture = (i, change) =>
    commit(now.current.segs.map((s, j) => (j === i && s.type === "img" ? { type: "img", line: setNewsPicture(s.line, 0, change) } : s)));
  const removePicture = (i) => {
    commit(removePictureSeg(now.current.segs, i));
    caret.current = null;
  };
  now.current = { segs, commit, setPicture };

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
        el?.setSelectionRange?.(head.length, head.length + name.length);
      });
    },
  }));

  // Which pictures stand side by side (the article's own rule). `rowAt` has
  // each row under its first picture; `swallowed` is everything else those
  // rows take in, the empty pieces between their pictures included.
  const rowAt = new Map();
  const swallowed = new Set();
  const rowSize = new Map();
  for (const row of pictureRowsOfSegs(segs)) {
    rowAt.set(row[0], row);
    for (let j = row[0] + 1; j <= row[row.length - 1]; j++) swallowed.add(j);
    for (const j of row) rowSize.set(j, row.length);
  }

  // A picture with text beside it takes the piece of writing after it into
  // its own block: `flowOf` has that piece under the picture, `flowed` is the
  // pieces drawn that way.
  const flowOf = new Map();
  const flowed = new Set();
  segs.forEach((s, i) => {
    if (s.type !== "img" || rowSize.has(i) || segs[i + 1]?.type !== "text") return;
    if (!newsPictures(s.line)[0]?.wrap) return;
    flowOf.set(i, i + 1);
    flowed.add(i + 1);
  });
  // Text beside the picture at `i`: the picture goes to its side, and the
  // cursor into the writing next to it.
  const writeBeside = (i) => {
    setPicture(i, { wrap: true });
    setTimeout(() => areas.current[i + 1]?.focus(), 60);
  };

  // A picture is taken by its image. From here to the release the pointer is
  // followed on the window: over another picture it marks that one's left or
  // right half, between paragraphs the nearest gap, and along its own line a
  // lone picture slides sideways. Everything that could be hit is measured
  // once, at the start; a page that scrolls meanwhile is allowed for.
  const grab = (i) => (e, figure) => {
    if ((e.button != null && e.button !== 0) || !figure || move.current) return;
    e.preventDefault();
    const p = newsPictures(segs[i].line)[0];
    const fig = figure.getBoundingClientRect();
    const line = figure.closest("[data-picture-row]")?.getBoundingClientRect() || fig;
    const pictures = Object.entries(stages.current)
      .filter(([j, el]) => el && Number(j) !== i && segs[j]?.type === "img")
      .map(([j, el]) => ({ j: Number(j), rect: el.querySelector("figure").getBoundingClientRect() }));
    const gaps = segs.flatMap((s, t) => {
      const el = areas.current[t];
      if (s.type !== "text" || !el || swallowed.has(t)) return [];
      return (flowed.has(t) ? measureFlowGaps(el, s.text) : measureGaps(el, s.text)).map((g) => ({ t, ...g }));
    });
    const d = {
      i,
      fromX: e.clientX,
      fig,
      room: line.width - fig.width,
      left: fig.left - line.left,
      slides: !rowSize.has(i) && p.width < 100,
      pictures,
      gaps,
      scrollY: window.scrollY,
      src: p.src,
      drop: null,
    };
    move.current = d;
    setDragging(i);

    const onMove = (ev) => {
      // The button was let go somewhere this page did not see it (outside the
      // window): nothing is being carried any more.
      if (ev.pointerType === "mouse" && ev.buttons === 0) return onCancel();
      const scrolled = window.scrollY - d.scrollY;
      const x = ev.clientX;
      const y = ev.clientY + scrolled; // where that is in the measurements taken at the start
      const hit = d.pictures.find((t) => inside(t.rect, x, y));
      const ownLine = y >= d.fig.top - 14 && y <= d.fig.bottom + 14;
      let next = null;
      if (hit) next = { type: "pic", j: hit.j, side: x < (hit.rect.left + hit.rect.right) / 2 ? "before" : "after" };
      else if (!ownLine && d.gaps.length) {
        const gap = d.gaps.reduce((best, g) => (Math.abs(g.y - y) < Math.abs(best.y - y) ? g : best));
        const frame = box.current?.getBoundingClientRect();
        if (frame) next = { type: "gap", t: gap.t, offset: gap.offset, top: gap.y - scrolled - frame.top };
      } else if (ownLine && d.slides && d.room >= 4) {
        let to = ((d.left + x - d.fromX) / d.room) * 100;
        for (const stop of [0, 50, 100]) if (Math.abs(to - stop) < 3) to = stop;
        now.current.setPicture(d.i, { x: to });
      }
      d.drop = next;
      setDrop(next);
      setGhost(next ? { x: ev.clientX, y: ev.clientY, src: d.src } : null);
    };
    const finish = (apply) => () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", onCancel);
      move.current = null;
      setDragging(null);
      setDrop(null);
      setGhost(null);
      if (!apply || !d.drop) return;
      const { segs: latest, commit: save } = now.current;
      save(d.drop.type === "pic" ? movePictureBeside(latest, d.i, d.drop.j, d.drop.side) : movePictureToGap(latest, d.i, d.drop.t, d.drop.offset));
      caret.current = null;
    };
    const onUp = finish(true);
    const onCancel = finish(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", onCancel, { once: true });
  };

  const lastIndex = segs.length - 1;
  const picture = (j) => {
    const p = newsPictures(segs[j].line)[0];
    if (!p) return null;
    return (
      <Picture
        key={j}
        p={p}
        rowOf={rowSize.get(j) || 0}
        flows={flowOf.has(j)}
        onBeside={() => writeBeside(j)}
        dragging={dragging === j}
        dropSide={drop?.type === "pic" && drop.j === j ? drop.side : null}
        onGrab={grab(j)}
        stageRef={(el) => {
          stages.current[j] = el;
        }}
        onChange={(change) => setPicture(j, change)}
        onRemove={() => removePicture(j)}
      />
    );
  };

  return (
    <div
      ref={box}
      className="relative flex min-h-[22rem] w-full cursor-text flex-col rounded-lg border border-border bg-card transition focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25"
      onClick={(e) => {
        // A click on the empty room under the last line goes to the last line.
        if (e.target === e.currentTarget) areas.current[lastIndex]?.focus();
      }}
    >
      {segs.map((s, i) => {
        if (swallowed.has(i) || flowed.has(i)) return null; // drawn with the row or picture it belongs to
        if (s.type === "img") {
          const row = rowAt.get(i);
          if (flowOf.has(i)) {
            const t = flowOf.get(i);
            return (
              <div key={i} data-picture-row className="flow-root px-3 py-2">
                {picture(i)}
                <FlowWriting
                  value={segs[t].text}
                  onChange={(text) => setText(t, text)}
                  onCaret={(at) => {
                    caret.current = { i: t, at };
                  }}
                  areaRef={(el) => {
                    areas.current[t] = el;
                  }}
                  placeholder="Write beside the picture…"
                  last={t === lastIndex}
                />
              </div>
            );
          }
          if (!row) return picture(i);
          return (
            <div key={i} className="px-3 py-2">
              <PictureRow>{row.map(picture)}</PictureRow>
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
            // An empty piece next to a picture still says it can be typed in.
            placeholder={segs.length === 1 ? placeholder : "Write here…"}
            last={i === lastIndex}
          />
        );
      })}
      {/* Where a dragged picture will land between two paragraphs. */}
      {drop?.type === "gap" && <span aria-hidden="true" className="pointer-events-none absolute left-3 right-3 h-1 -translate-y-1/2 rounded-full bg-brand" style={{ top: drop.top }} />}
      {ghost && (
        <img
          src={ghost.src}
          alt=""
          aria-hidden="true"
          className="pointer-events-none fixed z-50 w-28 rounded-md border-2 border-brand opacity-90 shadow-lg"
          style={{ left: ghost.x + 14, top: ghost.y + 14 }}
        />
      )}
    </div>
  );
});

export default NewsBodyEditor;
