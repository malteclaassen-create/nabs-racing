import { Link } from "react-router-dom";
import { useId } from "react";
import { linkDriverNames, parseNewsText, newsSections } from "./newsText.mjs";

// An article's text, drawn from the blocks newsText.mjs parses. Paths on this
// site open in the app, web addresses in a new tab. A row of buttons
// on top jumps to the sections: the writer's own [jump: …] places, else the
// ## headings when there are two or more. A [jump buttons] line moves the row
// from the top to that place. Driver names in the text (`drivers`, a list of
// { name, href }) are links to that driver's page.

// A picture's size as a share of the text column. On a phone the column is
// narrow already, so no picture goes below 14rem there (or the column, if
// that is narrower still).
const PICTURE_WIDTH = {
  small: "w-[40%] min-w-[min(100%,14rem)]",
  medium: "w-[60%] min-w-[min(100%,14rem)]",
  large: "w-[80%] min-w-[min(100%,14rem)]",
};
const PICTURE_SIDE = { left: "mr-auto", right: "ml-auto" };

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
      return (
        <Link
          key={i}
          to={r.href}
          className={`text-link underline decoration-link/40 underline-offset-2 transition hover:decoration-link ${
            r.w === "b" ? "font-bold" : "font-semibold"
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
    <div className="space-y-5 text-[16px] leading-relaxed text-medium [&>*]:scroll-mt-28">
      {!placed && menu}
      {blocks.map((b, i) => {
        const id = targets.has(i) ? anchor(i) : undefined;
        switch (b.type) {
          case "jump":
            return null;
          case "menu":
            return menu ? <div key={i}>{menu}</div> : null;
          case "h2":
            return (
              <h2 key={i} id={id} className="pt-2 font-display text-xl font-extrabold uppercase tracking-tight text-dark sm:text-2xl">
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
              <Tag key={i} id={id} className={`space-y-1.5 pl-6 ${b.type === "ol" ? "list-decimal" : "list-disc"}`}>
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
              <blockquote key={i} id={id} className="border-l-4 border-brand bg-surface2/60 px-4 py-3 italic text-dark">
                <Lines lines={b.lines} />
              </blockquote>
            );
          case "img":
            return (
              <figure
                key={i}
                id={id}
                className={`overflow-hidden rounded-xl ${b.frame === false ? "border border-border" : "border-2 border-brand"} ${PICTURE_WIDTH[b.size] || ""} ${PICTURE_SIDE[b.align] || (b.size ? "mx-auto" : "")}`}
              >
                <img src={b.src} alt={b.alt} loading="lazy" className="w-full object-cover" />
                {b.alt && (
                  <figcaption className={`px-3 py-2 text-xs text-light ${b.frame === false ? "" : "border-t-2 border-brand"}`}>{b.alt}</figcaption>
                )}
              </figure>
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
