import { Link } from "react-router-dom";
import { useId } from "react";
import { linkDriverNames, parseNewsText, newsSections } from "./newsText.mjs";

// An article's text, drawn from the blocks newsText.mjs parses. Paths on this
// site open in the app, web addresses in a new tab. A row of buttons
// on top jumps to the sections: the writer's own [jump: …] places, else the
// ## headings when there are two or more. A [jump buttons] line moves the row
// from the top to that place. Driver names in the text (`drivers`, a list of
// { name, href }) are links to that driver's page.

// A picture in the text column: `width` percent of the column wide, standing
// `x` percent of the way across the room left beside it (0 hard left, 100
// hard right). Two spacers share that room, so a picture that a phone's narrow
// column forces wider than its share (none goes below 14rem) still fits. It
// wears the frame in the league's colour unless `frame` is off. The editor
// draws its pictures with this too (components/NewsBodyEditor.jsx): it hangs
// its mouse handling on the image (`imageProps`, `imageClassName`), lays its
// handles over it (`children`) and puts a field to type in where the caption
// stands (`caption`).
//
// Two more ways to stand:
//   `wrap`     the writing after it flows beside it. The picture floats to
//              its side (left when x is in the left half). Only from tablet
//              width up: a phone's column is too narrow for both, so there
//              the picture takes the full width and the text follows.
//   `rowOf`    it is one of that many pictures side by side (PictureRow):
//              its width is its share of the row, less its part of the gaps.
//   `room`     (the editor's) something to stand in the empty room beside a
//              picture that is narrower than the column, on its wider side.
export function NewsPicture({ id, src, alt, width = 100, x = 50, frame = true, wrap = false, rowOf = 0, imageProps, imageClassName = "", caption, room, children }) {
  const narrow = width < 100;
  const below = caption ?? (alt || null);
  const look = `overflow-hidden rounded-xl ${frame ? "border-2 border-brand" : "border border-border"}`;
  const inside = (
    <>
      <div {...imageProps} className={`relative ${imageClassName}`}>
        <img src={src} alt={alt} loading="lazy" draggable={false} className="block w-full object-cover" />
        {children}
      </div>
      {below && (
        <figcaption className={`text-xs text-light ${caption ? "" : "px-3 py-2"} ${frame ? "border-t-2 border-brand" : ""}`}>{below}</figcaption>
      )}
    </>
  );
  if (rowOf > 1) {
    return (
      <figure id={id} style={{ flex: `0 1 calc(${width}% - ${(ROW_GAP_REM * (rowOf - 1)) / rowOf}rem)` }} className={`min-w-0 ${look}`}>
        {inside}
      </figure>
    );
  }
  if (wrap && narrow) {
    return (
      <figure
        id={id}
        style={{ "--picture-width": `${width}%` }}
        className={`w-full sm:mb-2 sm:w-[var(--picture-width)] ${x > 50 ? "sm:float-right sm:ml-5" : "sm:float-left sm:mr-5"} ${look}`}
      >
        {inside}
      </figure>
    );
  }
  return (
    <div id={id} data-picture-row className="clear-both flex">
      {narrow && (
        <span aria-hidden={room && x > 50 ? undefined : "true"} className="flex min-w-0" style={{ flexGrow: x }}>
          {x > 50 && room}
        </span>
      )}
      <figure style={narrow ? { width: `${width}%` } : undefined} className={`shrink-0 ${narrow ? "min-w-[min(100%,14rem)]" : "w-full"} ${look}`}>
        {inside}
      </figure>
      {narrow && (
        <span aria-hidden={room && x <= 50 ? undefined : "true"} className="flex min-w-0" style={{ flexGrow: 100 - x }}>
          {x <= 50 && room}
        </span>
      )}
    </div>
  );
}

// Pictures side by side, in the middle of the column, tops level.
const ROW_GAP_REM = 0.75;
export function PictureRow({ id, children }) {
  return (
    <div id={id} data-picture-row className="clear-both flex items-start justify-center" style={{ gap: `${ROW_GAP_REM}rem` }}>
      {children}
    </div>
  );
}

function jumpTo(id) {
  const el = document.getElementById(id);
  if (!el) return;
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
}

function Inline({ runs }) {
  return runs.map((r, i) => {
    if (r.t === "b") return <strong key={i} className="font-bold text-dark">{r.v}</strong>;
    if (r.t === "i") return <em key={i}>{r.v}</em>;
    if (r.t === "a") {
      return r.href.startsWith("/") ? (
        <Link key={i} to={r.href} className="font-semibold text-link underline-offset-2 hover:underline">
          {r.v}
        </Link>
      ) : (
        <a key={i} href={r.href} target="_blank" rel="noreferrer noopener" className="font-semibold text-link underline-offset-2 hover:underline">
          {r.v}
        </a>
      );
    }
    if (r.t === "driver") {
      // Quiet on purpose: an article can name half the grid, so a name reads
      // like the words around it and only a thin line says it is a link. The
      // link colour comes with the pointer. Bold and italic stay the writer's.
      return (
        <Link
          key={i}
          to={r.href}
          className={`underline decoration-link/[.55] decoration-1 underline-offset-[3px] transition hover:text-link hover:decoration-link ${
            r.w === "b" ? "font-bold text-dark" : ""
          } ${r.w === "i" ? "italic" : ""}`}
        >
          {r.v}
        </Link>
      );
    }
    return <span key={i}>{r.v}</span>;
  });
}

function Lines({ lines }) {
  return lines.map((runs, i) => (
    <span key={i}>
      {i > 0 && <br />}
      <Inline runs={runs} />
    </span>
  ));
}

export default function NewsBody({ text, drivers }) {
  const blocks = linkDriverNames(parseNewsText(text), drivers);
  const sections = newsSections(blocks);
  const uid = useId();
  const anchor = (i) => `${uid}-s${i}`;
  const targets = new Set(sections.map((s) => s.index));
  // The row sits on top unless the writer put it somewhere with [jump buttons].
  const placed = blocks.some((b) => b.type === "menu");
  const menu = sections.length > 0 && (
        <nav aria-label="Jump to a section" className="flex flex-wrap gap-2">
          {sections.map((s) => (
            <button
              key={s.index}
              type="button"
              onClick={() => jumpTo(anchor(s.index))}
              className="rounded-lg border border-border bg-surface2/60 px-3 py-1.5 text-sm font-semibold text-dark transition hover:border-brand/50"
            >
              {s.title}
            </button>
          ))}
        </nav>
  );
  return (
    <div className="flow-root space-y-5 text-[16px] leading-relaxed text-medium [&>*]:scroll-mt-28">
      {!placed && menu}
      {blocks.map((b, i) => {
        const id = targets.has(i) ? anchor(i) : undefined;
        switch (b.type) {
          case "jump":
            return null;
          case "menu":
            return menu ? <div key={i} className="clear-both">{menu}</div> : null;
          case "h2":
            return (
              <h2 key={i} id={id} className="clear-both pt-2 font-display text-xl font-extrabold uppercase tracking-tight text-dark sm:text-2xl">
                <Inline runs={b.inline} />
              </h2>
            );
          case "h3":
            return (
              <h3 key={i} id={id} className="font-display text-lg font-bold uppercase tracking-tight text-dark">
                <Inline runs={b.inline} />
              </h3>
            );
          case "ul":
          case "ol": {
            const Tag = b.type;
            return (
              <Tag key={i} id={id} className={`flow-root space-y-1.5 pl-6 ${b.type === "ol" ? "list-decimal" : "list-disc"}`}>
                {b.items.map((runs, j) => (
                  <li key={j}>
                    <Inline runs={runs} />
                  </li>
                ))}
              </Tag>
            );
          }
          case "quote":
            return (
              <blockquote key={i} id={id} className="flow-root border-l-4 border-brand bg-surface2/60 px-4 py-3 italic text-dark">
                <Lines lines={b.lines} />
              </blockquote>
            );
          case "img":
            return <NewsPicture key={i} id={id} src={b.src} alt={b.alt} width={b.width} x={b.x} frame={b.frame !== false} wrap={b.wrap} />;
          case "row":
            return (
              <PictureRow key={i} id={id}>
                {b.items.map((p, j) => (
                  <NewsPicture key={j} src={p.src} alt={p.alt} width={p.width} frame={p.frame !== false} rowOf={b.items.length} />
                ))}
              </PictureRow>
            );
          default:
            return (
              <p key={i} id={id}>
                <Lines lines={b.lines} />
              </p>
            );
        }
      })}
    </div>
  );
}
