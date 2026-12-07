import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useSeason } from "../context/SeasonContext.jsx";
import { seasonLabelOf } from "../utils/pageTitle.js";
import { useSeriesPath } from "../context/SeriesContext.jsx";
import { api, peekCached } from "../api/client.js";
import { useApi } from "../hooks/useApi.js";
import { useRoundDivision } from "../hooks/useRoundDivision.js";
import { ErrorBox, PageHeader, PageHeaderSkeleton, TableSkeleton, Skeleton, readableAccent, SmoothHeight } from "../components/ui.jsx";
import { useTheme } from "../hooks/useTheme.js";
import SlidingTabs from "../components/SlidingTabs.jsx";
import DivisionBoxes from "../components/DivisionBoxes.jsx";
import { REPORTS_OPEN_TO_MEMBERS, reportsPath } from "../reportsAccess.js";
import RaceResults from "../components/RaceResults.jsx";
import RaceLapChart from "../components/RaceLapChart.jsx";
import RaceFacts from "../components/RaceFacts.jsx";
import { raceClassesOf, shownClass, classSlice } from "../utils/raceClasses.mjs";
import { RaceRecapButton } from "../components/RaceRecap.jsx";
import RaceGallery from "../components/RaceGallery.jsx";
import RaceNews from "../components/RaceNews.jsx";
import VideoEmbed from "../components/VideoEmbed.jsx";
import UpcomingRacePanel from "../components/UpcomingRacePanel.jsx";
import { motionOff } from "../hooks/motion.js";
import CalendarSubscribe from "../components/CalendarSubscribe.jsx";
import CircuitMap from "../components/CircuitMap.jsx";
import Flag from "../components/Flag.jsx";
import { flagFor } from "../data/circuits.js";
import { hasOutline, useTrackOutlines } from "../data/trackOutlines.js";
import { useSpecificTitle, prettyTrack } from "../utils/pageTitle.js";
import { fmtRaceTime, raceKickoff, LIVE_WINDOW_MS } from "../utils/raceTime.js";
import { signupRaceIds } from "../utils/signupQueue.js";
import { youtubeId } from "../utils/videoLinks.js";
import { fmtRaceDate, fmtRaceDateFull } from "../utils/format.js";

// The calendar is built entirely from the season's races (DB), so it stays in
// sync with whatever the admin schedules. Championship rounds (number set) are
// clickable once completed; special events and training sessions once they
// have stored results.

// Pure + used both in early effects (deep-link handling, before any early
// return) and in the render body, so it lives at module scope rather than
// being redefined in two places.
function kindOf(r) {
  return r.type || (r.isSpecialEvent ? "SPECIAL" : "CHAMPIONSHIP");
}

// The facts of the round, or on a multi-class race of the class the table
// shows: its winner, its fastest lap, its pole. The qualifying sheet is the
// whole field, so on such a race the pole comes from the class's grid instead.
function ClassFacts({ race, results, quali, carClass }) {
  if (!raceClassesOf(race)) {
    return <RaceFacts key={`facts-${race.id}`} race={race} results={results} quali={quali} />;
  }
  const cls = shownClass(race, results, carClass);
  const slice = classSlice(race, results, cls);
  return <RaceFacts key={`facts-${race.id}-${cls}`} race={slice.race} results={slice.results} quali={null} />;
}

// A screen with a play mark on it, for the Highlights button. Deliberately not
// the Replay button's solid triangle sitting next to it: two play triangles in
// a row would read as one control drawn twice.
function HighlightsIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-3.5 w-3.5 text-brand"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2.5" y="4.5" width="19" height="15" rx="3" />
      <path d="M10.5 9.5l4.5 2.5-4.5 2.5v-5z" />
    </svg>
  );
}

// The championship rounds in calendar order: the "Rounds" rail, and the list
// the default selection below picks from.
function championshipRounds(races) {
  return (races || [])
    .filter((r) => kindOf(r) === "CHAMPIONSHIP" && r.number != null)
    .sort((a, b) => a.number - b.number);
}

// ---------------------------------------------------------------------------
// Which round the page opens on when the address names none: the last one with
// a result in, every visit, for as long as it stands.
//
// It used to give a freshly saved result a single showing and then open on the
// round ahead, on the theory that signing up is the thing still left to do. In
// practice the result is what people come back for, again and again, while the
// round ahead is one tap away on the rail and already has its own card on the
// home page. Only a season that has not run a round yet opens on the coming
// round, because there is no result to open on.
// ---------------------------------------------------------------------------
function pickDefaultRound(rounds) {
  const lastDone = [...rounds].reverse().find((r) => r.isCompleted) || null;
  return lastDone || rounds.find((r) => !r.isCompleted) || null;
}

// A round whose date isn't fixed yet renders "Date TBA" rather than the literal
// string "Invalid Date" (same guard as fmtFull on the home page).
function fmtDate(d) {
  return d ? fmtRaceDateFull(d) : "Date TBA";
}

// Live ticking countdown to a future kickoff. Renders nothing once it passes.
function Countdown({ date }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const target = raceKickoff(date);
  if (!target) return null;
  const diff = target.getTime() - now;
  if (diff <= 0) return null;
  const days = Math.floor(diff / 86400000);
  const h = Math.floor(diff / 3600000) % 24;
  const m = Math.floor(diff / 60000) % 60;
  const s = Math.floor(diff / 1000) % 60;
  const parts = days > 0 ? [`${days}d`, `${h}h`, `${m}m`] : [`${h}h`, `${m}m`, `${s}s`];
  return (
    <span className="flex items-center gap-1.5 font-mono text-sm font-bold tabular-nums text-dark">
      {parts.map((p) => (
        <span key={p} className="rounded-md bg-brand/15 px-1.5 py-0.5">{p}</span>
      ))}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Round rail — the list of championship rounds for flipping between results.
// Scrolls horizontally on phones; becomes a vertical sidebar next to the
// results table from `lg` up.
// ---------------------------------------------------------------------------
// Mask for the round rail: fades only the sides that have more content behind
// them. No side scrollable -> no mask at all (an inline `undefined` leaves the
// element unmasked), so a short rail keeps crisp edges.
const FADE = "18px";
function edgeMask({ left, right }) {
  if (!left && !right) return undefined;
  const stops = [
    left ? `transparent, black ${FADE}` : "black",
    right ? `black calc(100% - ${FADE}), transparent` : "black",
  ].join(", ");
  const img = `linear-gradient(to right, ${stops})`;
  return { maskImage: img, WebkitMaskImage: img };
}

function RoundRail({ races, selectedId, onSelect, signupIds }) {
  // Before the page has picked a round (one render after the list lands) the
  // rail is about to centre on the last finished one; fan out from there so the
  // chips do not get re-timed halfway through their entrance.
  const picked = races.findIndex((r) => r.id === selectedId);
  const activeIdx = picked >= 0 ? picked : races.reduce((last, r, i) => (r.isCompleted ? i : last), -1);
  const scrollerRef = useRef(null);
  const activeRef = useRef(null);
  // Which sides can still be scrolled to — drives the edge fade above.
  const [edges, setEdges] = useState({ left: false, right: false });

  // Called on scroll, on resize, whenever the contents change (switching tabs
  // swaps the whole list) and right after the centring scroll below — that one
  // runs during mount, where its scroll event can land before the listener is
  // attached, so it reports in directly rather than relying on the event.
  const syncEdges = useCallback(() => {
    const c = scrollerRef.current;
    if (!c) return;
    const max = c.scrollWidth - c.clientWidth;
    // 1px slack: sub-pixel widths otherwise leave a permanent phantom fade.
    setEdges({ left: c.scrollLeft > 1, right: c.scrollLeft < max - 1 });
  }, []);

  useEffect(() => {
    const c = scrollerRef.current;
    if (!c) return;
    syncEdges();
    c.addEventListener("scroll", syncEdges, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncEdges) : null;
    ro?.observe(c);
    // Rotating the phone or crossing into the lg sidebar layout changes what
    // overflows; the window event covers that even where the observer above
    // doesn't report a box change.
    window.addEventListener("resize", syncEdges);
    // The display font landing widens the chips after first paint.
    const t = setTimeout(syncEdges, 350);
    return () => {
      c.removeEventListener("scroll", syncEdges);
      window.removeEventListener("resize", syncEdges);
      ro?.disconnect();
      clearTimeout(t);
    };
  }, [races, selectedId, syncEdges]);

  // On phones the rail is a horizontal strip. Centre the selected round so the
  // latest races are in view straight away, instead of forcing a long scroll
  // from round 1. No-op when the rail is the vertical sidebar (lg+), where the
  // strip doesn't overflow horizontally.
  // The first placement is instant (nobody wants to watch the strip travel from
  // round 1 on arrival); every pick after that glides the chip to the middle, so
  // the strip follows your thumb instead of jumping under it.
  const placed = useRef(false);
  useEffect(() => {
    const first = !placed.current;
    const centre = (behavior) => {
      const c = scrollerRef.current;
      const a = activeRef.current;
      if (!c || !a) return;
      if (c.scrollWidth <= c.clientWidth) return; // vertical sidebar / fits
      const cRect = c.getBoundingClientRect();
      const aRect = a.getBoundingClientRect();
      const delta = aRect.left - cRect.left - (c.clientWidth / 2 - a.clientWidth / 2);
      placed.current = true;
      c.scrollTo({ left: c.scrollLeft + delta, behavior: first || motionOff() ? "auto" : behavior });
      syncEdges();
    };
    // Twice on arrival: once after paint, once after the display font has
    // loaded — the buttons widen with it, which used to leave the strip parked
    // on round 1. A later pick needs only the one glide; a second, instant
    // correction 350ms in would cut it off halfway.
    const raf = requestAnimationFrame(() => centre("smooth"));
    const t = first ? setTimeout(() => centre("auto"), 350) : 0;
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
    };
  }, [selectedId, races, syncEdges]);

  return (
    <div
      ref={scrollerRef}
      // The edge fade is a "there's more that way" hint, so it's applied per
      // side and only while that side actually has more to scroll to: a rail
      // that fits (one training session) or one scrolled to its end gets a
      // clean, unfaded edge instead of looking cut off for no reason. At lg the
      // rail is the vertical sidebar and never scrolls sideways, so both sides
      // come out false and the mask drops away on its own.
      style={edgeMask(edges)}
      // pt-1: the selected chip's ring is drawn OUTSIDE its box, and a
      // horizontal scroller clips vertically too (overflow-x:auto forces
      // overflow-y:auto), so without a little headroom the ring's top edge got
      // shaved off. Not needed at lg, where the rail is the unclipped sidebar
      // and the padding would push the first chip out of line with the table.
      // `cascade`: the rounds deal themselves out one after another like every
      // other list on the site (standings rows, line-up cards). The container
      // picks up .is-visible from the global scroll-reveal pass and each child
      // fans out on its own --i.
      // `rail-from-active`: on a phone the rail is scrolled to the selected
      // round, so dealing the chips out from round 1 had the ones actually on
      // screen (round 10 and its neighbours) arrive last, well after the table
      // below them. There they fan out from the selected chip instead (--d,
      // see index.css); the vertical sidebar keeps the top-down order.
      className="cascade rail-from-active scrollbar-slim flex gap-2 overflow-x-auto overflow-y-hidden pb-2 pt-1 lg:flex-col lg:gap-1.5 lg:overflow-visible lg:pb-0 lg:pt-0"
    >
      {races.map((r, i) => {
        const flag = flagFor(r.track, r.country);
        const active = r.id === selectedId;
        const done = r.isCompleted;
        // The round that is taking answers right now (utils/signupQueue.js —
        // the same rule the Attendance page and the "Sign up now" button
        // follow, so the rail can never point at a round they would refuse).
        // Green means run, brand means yours to act on: the accent the "Next
        // up" card and that button already wear, rather than a fourth colour
        // saying a fifth thing.
        const signup = !done && !!signupIds?.has(r.id);
        const border = active
          ? "border-brand ring-1 ring-brand bg-brand/10"
          : done
          ? "border-emerald-500/40 bg-emerald-500/[0.06] hover:bg-emerald-500/10"
          : signup
          ? "border-brand/60 bg-brand/[0.07] hover:bg-brand/[0.12]"
          : "border-border bg-card hover:bg-surface2";
        return (
          <button
            key={r.id}
            ref={active ? activeRef : undefined}
            type="button"
            onClick={() => onSelect(r.id)}
            aria-pressed={active}
            style={{ "--i": i, "--d": activeIdx < 0 ? i : Math.abs(i - activeIdx) }}
            className={`group flex shrink-0 items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-left transition active:scale-[0.97] lg:w-full lg:shrink ${border}`}
          >
            <span className={`font-display text-lg font-black leading-none tabular-nums ${active || signup ? "text-dark" : done ? "text-ok" : "text-faint group-hover:text-light"}`}>
              {r.number != null ? String(r.number).padStart(2, "0") : kindOf(r) === "TRAINING" ? "TR" : "SE"}
            </span>
            {flag && <Flag code={flag.country} title={flag.countryName} />}
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="truncate font-display text-sm font-bold uppercase tracking-tight text-dark">{r.track}</span>
              {/* The date, not the word. "Upcoming" told you what the greyed-out
                  styling already told you; the question someone scanning this
                  rail actually has is WHEN. Done rounds get their date too
                  rather than the word "Done" — the tick and the green carry
                  that, and a rail where half the rows answer a different
                  question than the other half is the sort of thing that reads
                  as unfinished. A round with no date on file still falls back
                  to the words, since a blank line answers nothing. */}
              <span className={`flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-wider ${done ? "text-ok" : "text-light"}`}>
                {done && (
                  <svg viewBox="0 0 16 16" className="h-3 w-3 shrink-0" fill="currentColor" aria-hidden="true">
                    <path d="M6.2 11.3 3 8.1l1.1-1.1 2.1 2.1 5-5L12.3 5z" />
                  </svg>
                )}
                {fmtRaceDate(r.date) || (done ? "Done" : "Upcoming")}
              </span>
            </span>
            {/* The only thing on this rail that is an invitation rather than a
                record, so it sits on the right, clear of the name and the
                date. Normally exactly one round wears it (sign-up runs one
                round at a time); a later round an admin has forced open wears
                it too, which is the point of forcing it. The chip itself is
                not the sign-up: pressing it opens the round, and the round's
                panel carries the button. */}
            {signup && (
              <span className="pill ml-auto shrink-0 bg-brand/25 text-[9px] tracking-wider text-dark">
                Sign up
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Calendar card — the circuit outline is a full-card watermark. Completed
// championship rounds are buttons that load results; SEs and upcoming rounds
// are static info cards.
// ---------------------------------------------------------------------------
const EMERALD = "#10b981";
// Reads the live brand accent (--c-brand, series-overridable — see index.css)
// rather than a fixed hex, so a series' recoloured accent reaches this inline
// style too.
const BRAND = "rgb(var(--c-brand))";
const SKY = "#0ea5e9"; // training sessions

function RaceCard({ r, isNext, selected, onSelect, index = 0 }) {
  // The winning team is named in its own colour. Raw, that fails the contrast
  // bar for most of the grid on one theme or the other, so it is nudged just
  // far enough to carry (see readableAccent) and left alone when it already does.
  const { theme } = useTheme();
  const kind = r.type || (r.isSpecialEvent ? "SPECIAL" : "CHAMPIONSHIP");
  const se = kind === "SPECIAL";
  const training = kind === "TRAINING";
  const e = { number: r.number, track: r.track, date: r.date };
  // Training sessions run on real circuits, so their outline still draws. A
  // circuit the site has no outline for draws the one an admin uploaded.
  useTrackOutlines();
  const circuit = !se && hasOutline(r.track);
  const flag = se ? null : flagFor(r.track, r.country);
  const done = !!r.isCompleted;
  // Trainings and special events with stored results open like a round (not
  // scored, but viewable).
  const clickable = done && (kind === "CHAMPIONSHIP" || r.resultCount > 0);
  const dbRace = r;

  const tone = training ? SKY : se || done ? EMERALD : isNext ? BRAND : null;

  let pill;
  if (training) pill = <span className="pill bg-sky-500/15 text-sky-600">Training</span>;
  else if (se) pill = <span className="pill bg-emerald-500/15 text-ok">Special Event</span>;
  else if (done) pill = <span className="pill bg-emerald-500/15 text-ok">View results</span>;
  else if (isNext) pill = <span className="pill bg-brand/30 text-dark">Next up</span>;
  else pill = <span className="pill bg-surface2 text-light">Upcoming</span>;

  const inner = (
    // The card's state is the frame, and only the frame: a completed round is
    // ringed green, the next one pink, a training session blue. There used to
    // be a coloured seam along the top edge as well, saying the same thing a
    // second time an inch from where the border already said it.
    <div
      className={`shine relative h-44 overflow-hidden rounded-2xl border bg-card transition ${
        selected ? "border-emerald-500 ring-2 ring-emerald-500/50" : isNext ? "border-brand/50" : "border-border"
      }`}
      style={!selected && !isNext && tone ? { borderColor: tone } : undefined}
    >
      {/* The round's country, as the card's own backdrop. It was a 20px flag
          beside the track name; at this size it is the first thing you see
          across a grid of twelve cards, and the name no longer has to share
          its line. Two things keep the text legible over it: the picture is
          faint to begin with, and a veil in the card's own colour sits between
          it and the content — one veil for both themes, since it is the card
          colour that changes, not this rule. The flags are 80px wide (the
          largest size self-hosted), so blown up to card width they are soft
          rather than sharp, which is exactly what a backdrop wants. */}
      {flag && (
        <div className="pointer-events-none absolute inset-0" aria-hidden="true">
          <img
            src={`/flags/w80/${String(flag.country).toLowerCase()}.png`}
            alt=""
            loading="lazy"
            onError={(e) => (e.currentTarget.style.display = "none")}
            // Strongest across the top, where the only things on the card are
            // two solid chips that bring their own background, and gone by the
            // bottom, where the track name, the date and the winner live. The
            // flag gets to be recognisable without ever being behind a word.
            style={{
              maskImage: "linear-gradient(to bottom, #000 0%, rgba(0,0,0,0.35) 55%, transparent 92%)",
              WebkitMaskImage: "linear-gradient(to bottom, #000 0%, rgba(0,0,0,0.35) 55%, transparent 92%)",
            }}
            className="h-full w-full scale-110 object-cover opacity-[0.3] blur-[1px] saturate-150"
          />
        </div>
      )}

      {/* watermark: circuit outline, or a ghost "SE" / "TR" for a special event
          or a training without one. A round on a circuit with no outline at
          all shows its flag alone, not a borrowed "SE". */}
      {circuit ? (
        // The outline is drawn in the text's own colour rather than the card's
        // state colour: a green line at 18% over a flag was a suggestion of a
        // circuit, not a circuit. White on the dark theme, ink on the light
        // one, and heavier — it is the one thing on the card that says WHICH
        // track this is before the name is read.
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center p-7"
          style={{ color: "var(--c-text)" }}
        >
          <CircuitMap track={e.track} animate={isNext} className="h-full w-full opacity-40" strokeWidth={2.4} />
        </div>
      ) : (se || training) && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className={`ghost-numeral select-none text-[7rem] leading-none ${training ? "text-sky-500/10" : "text-ok/10"}`}>
            {training ? "TR" : "SE"}
          </span>
        </div>
      )}

      {/* content */}
      <div className="relative flex h-full flex-col justify-between p-4">
        <div className="flex items-start justify-between">
          <div className="flex h-10 min-w-10 items-center justify-center rounded-xl bg-ink px-2.5 font-display text-base font-black tabular-nums text-white shadow">
            {training ? "TR" : se ? "SE" : `R${e.number}`}
          </div>
          {pill}
        </div>
        <div className="space-y-1.5">
          {/* Mirrored rows: track name (left) ↔ winner name (right), then
              date/time (left) ↔ winner's team (right) — the two card halves
              read as the same layout. */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              {/* The flag moved to the card's backdrop; the country stays here
                  for anyone reading with a screen reader or hovering. */}
              <h4
                title={flag?.countryName || undefined}
                className={`truncate font-display text-xl font-extrabold uppercase tracking-tight ${training ? "text-sky-600" : se ? "text-ok" : "text-dark"}`}
              >
                {e.track}
              </h4>
            </div>
            {done && r.winner && (
              <div
                className="flex min-w-0 max-w-[48%] shrink-0 items-center gap-2.5"
                title={`Winner: ${r.winner.name}${r.winner.team ? ` · ${r.winner.team.name}` : ""}`}
              >
                <div className="min-w-0 text-right">
                  <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-light">Winner</div>
                  <div className="truncate font-display text-base font-extrabold uppercase leading-tight tracking-tight text-dark">
                    {r.winner.name}
                  </div>
                </div>
                {r.winner.photoUrl && (
                  <img
                    src={r.winner.photoUrl}
                    alt=""
                    loading="lazy"
                    className="h-8 w-8 shrink-0 rounded-full border-2 object-cover"
                    style={{ borderColor: r.winner.team?.color || "var(--c-border)" }}
                  />
                )}
              </div>
            )}
          </div>
          <div className="flex items-end justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-semibold tabular-nums text-medium">{fmtDate(e.date)}</span>
                {/* Rounds with a gallery say so, quietly. Without this nobody
                    would know to open the round to find the photos. */}
                {r.photoCount > 0 && (
                  <span
                    className="inline-flex items-center gap-1 font-mono text-[11px] font-bold tabular-nums text-light"
                    title={`${r.photoCount} photo${r.photoCount === 1 ? "" : "s"} from this round`}
                  >
                    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2"
                      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M3 8a2 2 0 012-2h2.5l1.2-2h6.6L16.5 6H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V8zM12 16a3.5 3.5 0 100-7 3.5 3.5 0 000 7z" />
                    </svg>
                    {r.photoCount}
                  </span>
                )}
              </div>
              <div className="font-mono text-xs text-light">{e.date ? fmtRaceTime(e.date) : "Time TBA"}</div>
            </div>
            {isNext && !done && <Countdown date={e.date} />}
            {done && r.winner?.team && (
              <div
                className="min-w-0 max-w-[48%] truncate text-right font-mono text-[11px] font-bold uppercase tracking-wider"
                style={{
                  color: r.winner.team.color
                    ? readableAccent(r.winner.team.color, { dark: theme === "dark" })
                    : "var(--c-light)",
                }}
              >
                {r.winner.team.name}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  if (clickable) {
    return (
      <button
        type="button"
        onClick={() => onSelect(dbRace.id)}
        aria-pressed={selected}
        style={{ "--i": index }}
        className="lift block w-full text-left"
      >
        {inner}
      </button>
    );
  }
  return (
    <div style={{ "--i": index }}>{inner}</div>
  );
}

// The results card with nothing in it yet: as long as the result will be (one
// row per car, the rail knows how many) at the row heights of the phone list
// and the desktop table, so the background stands at its full size and the
// drivers deal into it.
function ResultsShell({ count }) {
  return (
    <div className="card overflow-hidden" aria-hidden="true">
      <div className="hidden h-[41px] border-b border-border bg-surface2/50 md:block" />
      <div className="h-[calc(var(--n)*66px)] md:h-[calc(var(--n)*64px)]" style={{ "--n": Math.max(count || 20, 4) }} />
    </div>
  );
}

export default function Races() {
  const { data: races, loading, error, reload } = useApi(useCallback(() => api.races(), []));
  // Picked on the very first render when the calendar is already in memory
  // (see useApi), so the results panel is there from the first frame instead
  // of arriving a render later and pushing everything under it down. A deep
  // link is left to its own effect below, which also switches tab and scrolls.
  const [selectedId, setSelectedId] = useState(() => {
    if (!races?.length) return null;
    const want = new URLSearchParams(window.location.search).get("race");
    if (want && races.some((r) => r.id === want)) return null;
    return pickDefaultRound(championshipRounds(races))?.id ?? null;
  });
  // Set by the first pick on the rail. Until then the panel arrives with the
  // page (its cards rise in one by one); after it, a pick swaps the panel with
  // one short fade instead of blanking it and building it up again.
  const [switched, setSwitched] = useState(false);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);
  const [tab, setTab] = useState("rounds"); // "rounds" | "se"
  const panelRef = useRef(null);
  // Deep link: /races?race=<id> opens the explorer on a specific round (used by
  // the "next race" sign-up links on the home card and the driver profiles).
  // An optional &season=<number> first steers the site to that season — driver
  // profiles of archived seasons link here while the visitor may be viewing a
  // different one. The param is consumed immediately so the season switcher
  // isn't overridden afterwards.
  const [searchParams, setSearchParams] = useSearchParams();
  const wantRaceId = searchParams.get("race");
  const wantSeason = searchParams.get("season");
  const { season, setSeason, current, active: activeSeason } = useSeason();
  // The season belongs in the heading, not only in the switcher above it.
  // Eight seasons of this page otherwise share one H1, so neither a reader
  // landing from a search nor the search engine itself can tell them apart —
  // and the tab title has named the season all along. Same label as there
  // (utils/pageTitle.js), so the two never disagree.
  const seasonName = seasonLabelOf(current);
  const seasonHeading = seasonName ? `${seasonName} Races` : "Races";
  // Which series' "already seen" list to consult (each series runs its own
  // calendar, so each keeps its own memory).
  const { slug } = useSeriesPath();
  useEffect(() => {
    if (!wantSeason || season == null) return;
    const n = Number(wantSeason);
    const next = new URLSearchParams(searchParams);
    next.delete("season");
    setSearchParams(next, { replace: true });
    if (Number.isFinite(n) && n !== season) setSeason(n);
  }, [wantSeason, season, setSeason, searchParams, setSearchParams]);

  // Sign-up + attendance for upcoming rounds now lives on the /attendance page;
  // the Races page shows the UpcomingRacePanel (countdown, circuit, track record).

  // A round the ADDRESS asked for is a page of its own as far as a search engine
  // is concerned, and the round is the most specific thing that page can be
  // called. Deliberately not the explorer's current pick: that defaults to the
  // latest round, and titling the calendar after it would make the calendar look
  // like a duplicate of that round's own page. Wording mirrors the title the
  // server ships for this address (backend/src/lib/pageMeta.js).
  //
  // Above the early returns below, because a hook has to run on every render.
  const linkedRace = wantRaceId && races ? races.find((r) => r.id === wantRaceId) : null;
  useSpecificTitle(
    linkedRace
      ? `${prettyTrack(linkedRace.track)}${linkedRace.isCompleted ? " results" : ""} · ${
          linkedRace.number != null
            ? `Round ${linkedRace.number}`
            : kindOf(linkedRace) === "TRAINING"
              ? "Training session"
              : "Special event"
        }, ${current?.name || `Season ${season}`} · NABS Racing League`
      : null
  );

  // Which rounds carry the "Sign up now" button, and the sign-up state of the
  // selected one. Both come from the events feed via the shared queue rule
  // (utils/signupQueue.js), so this page can never offer a sign-up the
  // Attendance page then refuses: normally just the round we are on, plus any
  // round an admin has forced open. Fetched once here rather than per panel.
  const events = useApi(useCallback(() => api.events(), []));
  const signupIds = useMemo(() => signupRaceIds(events.data), [events.data]);
  const eventById = useMemo(
    () => new Map((events.data || []).map((e) => [e.id, e])),
    [events.data]
  );

  // Explicit deep link (?race=<id>): always honour it and bring the explorer
  // into view. Keyed only on the id/races so a later manual pick isn't reverted.
  useEffect(() => {
    if (!wantRaceId || !races) return;
    const target = races.find((r) => r.id === wantRaceId);
    if (target) {
      setSelectedId(target.id);
      // The explorer only lists ONE session type at a time — switch to the
      // linked race's own tab so it's actually visible (and highlighted) in
      // the rail, not just selected behind the scenes.
      const k = kindOf(target);
      setTab(k === "TRAINING" ? "training" : k === "SPECIAL" ? "se" : "rounds");
      requestAnimationFrame(() => panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  }, [wantRaceId, races]);

  // Layout effect: the pick lands before the first paint with the calendar, so
  // no frame shows the page without its results panel.
  useLayoutEffect(() => {
    if (!races || !races.length || selectedId) return;
    // A valid ?race=<id> is handled by the effect above; anything else opens on
    // the round pickDefaultRound chooses (the last one with a result in). The
    // "rounds" tab is the initial tab, so the pick stays inside it.
    if (wantRaceId && races.some((r) => r.id === wantRaceId)) return;
    const race = pickDefaultRound(championshipRounds(races));
    if (!race) return;
    setSelectedId(race.id);
  }, [races, selectedId, wantRaceId]);

  // Race | Qualifying view of the selected round (the switcher sits in the
  // round header row). The choice is STICKY across race switches on purpose:
  // browsing qualifying results round by round shouldn't need re-flipping the
  // toggle every time. A round without quali simply falls back to the race
  // table (RaceResults handles that) until one with quali is picked again.
  // A link can open a tab directly: the Division 2 results post links to its
  // round with `session=div2` (backend resultsPostService.js).
  const [session, setSession] = useState(() => (searchParams.get("session") === "div2" ? "div2" : "race"));
  // Table or lap-by-lap chart — a view of the same classification, not another
  // section under it: the round panel is long enough already, so the chart
  // stands in the table's place. Resets to the table on every round change,
  // because the table is what somebody opening a round came for.
  const [view, setView] = useState("table");

  // Whether the round's highlights player is folded out. Per round, not sticky:
  // the button is there to be pressed for the round you are looking at, and a
  // video that unfolds itself on every round you click through would fight the
  // classification for the screen.
  const [showHighlights, setShowHighlights] = useState(false);
  useEffect(() => setShowHighlights(false), [selectedId]);
  useEffect(() => setView("table"), [selectedId]);
  // The class shown on a multi-class race (GTP | GT3, utils/raceClasses.mjs).
  // Held here rather than in the table so the facts under it follow the same
  // class. Every race opens on its fastest class.
  const [carClass, setCarClass] = useState(null);
  useEffect(() => setCarClass(null), [selectedId]);

  // The sprint classification of a sprint+feature weekend: its own hidden race
  // row, fetched through the same endpoint as any round, but only once the
  // Sprint tab is actually opened — same manners as the lap chart above.
  const [sprint, setSprint] = useState({ raceId: null, data: null, loading: false, error: null });
  const sprintAsked = useRef(null);
  const sprintRaceId = detail?.race?.sprintRaceId || null;
  useEffect(() => {
    if (session !== "sprint" || !sprintRaceId || sprintAsked.current === sprintRaceId) return;
    sprintAsked.current = sprintRaceId;
    let alive = true;
    setSprint({ raceId: sprintRaceId, data: null, loading: true, error: null });
    api
      .raceResults(sprintRaceId)
      .then((d) => alive && setSprint({ raceId: sprintRaceId, data: d, loading: false, error: null }))
      .catch((e) => alive && setSprint({ raceId: sprintRaceId, data: null, loading: false, error: e.message }));
    return () => {
      alive = false;
    };
  }, [session, sprintRaceId]);
  // Division 2: the round's second field, which raced at the same time on the
  // second server. Its own hidden race row, fetched as soon as the round has
  // one: the Div 2 box carries its own Race | Quali switch, and whether there
  // is a Div 2 qualifying to offer is only known from that answer.
  const [div2, setDiv2] = useState({ raceId: null, data: null, loading: false, error: null });
  const div2Asked = useRef(null);
  const div2RaceId = detail?.race?.division2RaceId || null;
  useEffect(() => {
    if (!div2RaceId || div2Asked.current === div2RaceId) return;
    div2Asked.current = div2RaceId;
    let alive = true;
    setDiv2({ raceId: div2RaceId, data: null, loading: true, error: null });
    api
      .raceResults(div2RaceId)
      .then((d) => alive && setDiv2({ raceId: div2RaceId, data: d, loading: false, error: null }))
      .catch((e) => alive && setDiv2({ raceId: div2RaceId, data: null, loading: false, error: e.message }));
    return () => {
      alive = false;
    };
  }, [div2RaceId]);
  // A round opens on the race the signed-in member drove in: Division 2 for
  // whoever is in its classification, Division 1 for whoever is in the
  // round's own, and otherwise the field they race in this season (the way
  // the Live page and the standings open on it). It follows them from round
  // to round, a reserve who drove both fields included, until they (or a
  // link) pick a tab by hand.
  const sessionPicked = useRef(searchParams.get("session") != null);
  const pickSession = (s) => {
    sessionPicked.current = true;
    setSession(s);
  };
  const mine = useRoundDivision({
    feature: detail?.race?.id === selectedId ? detail : null,
    div2RaceId: sessionPicked.current ? null : div2RaceId,
    seasonIsLive: !!activeSeason && current?.id === activeSeason.id,
  });
  useEffect(() => {
    if (sessionPicked.current || !div2RaceId || !mine.division) return;
    // Race or quali stays what it was, only the division follows the driver.
    setSession((s) =>
      mine.division === 2
        ? s === "quali" || s === "div2quali"
          ? "div2quali"
          : "div2"
        : s === "div2quali"
          ? "quali"
          : s === "div2"
            ? "race"
            : s
    );
  }, [selectedId, div2RaceId, mine.division]);
  // The choice is sticky across rounds (see above) — a round without a sprint
  // shows its race table instead of an empty Sprint view, and a Division 2
  // without a qualifying on file shows its race.
  const div2HasQuali = div2.raceId === div2RaceId && div2.data?.quali?.length > 0;
  const shownSession =
    (session === "sprint" && !sprintRaceId) || ((session === "div2" || session === "div2quali") && !div2RaceId)
      ? "race"
      : session === "div2quali" && div2.raceId === div2RaceId && div2.data && !div2HasQuali
        ? "div2"
        : session;

  // The lap-by-lap data, fetched only once somebody actually asks for that
  // view: it is a point per car per lap, which is a lot of numbers to send to
  // everyone who opens a round to read the result. Kept per race, so flipping
  // back and forth costs one request; `alive` guards a slow answer for a round
  // the visitor has already left, exactly like the detail fetch below.
  //
  // Which race: the feature (the round's own row) or, on the Sprint tab, the
  // sprint's hidden race row. The endpoint answers for either — a sprint is
  // archived under the event's number with a "-sprint" suffix and the server
  // reads it back the same way — so the sprint has the same view as the race.
  const lapsRaceId = shownSession === "sprint" ? sprintRaceId : shownSession === "div2" ? div2RaceId : selectedId;
  const [laps, setLaps] = useState({ raceId: null, data: null, loading: false, error: null });
  // Which race the fetch above has already been started for. A ref, not the
  // state it writes: keeping it in the dependency list re-ran the effect the
  // moment the request registered itself, and the re-run's cleanup declared
  // the answer stale before it arrived — the panel sat on "Reading the laps…"
  // for ever.
  const lapsAsked = useRef(null);
  useEffect(() => {
    if (view !== "chart" || !lapsRaceId || lapsAsked.current === lapsRaceId) return;
    lapsAsked.current = lapsRaceId;
    let alive = true;
    setLaps({ raceId: lapsRaceId, data: null, loading: true, error: null });
    api
      .raceLaps(lapsRaceId)
      .then((d) => alive && setLaps({ raceId: lapsRaceId, data: d, loading: false, error: null }))
      .catch((e) => alive && setLaps({ raceId: lapsRaceId, data: null, loading: false, error: e.message }));
    return () => {
      alive = false;
    };
  }, [view, lapsRaceId]);
  // The chart (or what stands in for it while it loads / when there is none),
  // shared by the feature's and the sprint's view. Keyed on the race so each
  // one plays its own replay from lap 1.
  const lapPanel =
    laps.loading || laps.raceId !== lapsRaceId ? (
      <div className="px-5 py-10 text-center text-sm text-light">Reading the laps…</div>
    ) : laps.error ? (
      <div className="px-5 py-10 text-center text-sm text-bad">{laps.error}</div>
    ) : laps.data?.available ? (
      <RaceLapChart key={lapsRaceId} data={laps.data} />
    ) : (
      <div className="px-5 py-10 text-center text-sm text-light">This round has no lap-by-lap data on file.</div>
    );

  useEffect(() => {
    if (!selectedId) return;
    // `alive` guards against a slow answer for the PREVIOUS round landing after
    // a faster one for the round the visitor has since clicked: without it, the
    // old table would overwrite the new one and sit under the wrong heading.
    let alive = true;
    // A round already seen this visit shows its table at once (the api
    // client's memory) while the fresh one is fetched.
    const hit = peekCached(() => api.raceResults(selectedId));
    if (hit) setDetail(hit.data);
    setDetailLoading(!hit);
    setDetailError(null);
    api
      .raceResults(selectedId)
      .then((d) => alive && setDetail(d))
      .catch((e) => alive && !hit && setDetailError(e.message))
      .finally(() => alive && setDetailLoading(false));
    return () => {
      alive = false;
    };
  }, [selectedId]);

  // A round switch does not move the page — with one exception, and the
  // exception is why "never scroll" was not quite right either.
  //
  // The panel is as tall as what is in it: 2744px for a 37-car result, 768px
  // for a sign-up card. Read down to the race facts of a finished round, pick
  // an upcoming one, and two thousand pixels vanish from under a scroll
  // position that stays exactly where it was. You have not moved, and yet you
  // are looking at the calendar, well past the round you just asked for.
  //
  // The correction happens in the SAME commit as the change, before the browser
  // paints, which is the whole point. Doing it on a timer afterwards — the
  // first version waited for the height to settle — meant the page really did
  // drop you at the calendar for a moment and then hauled you back up. Now
  // there is no frame in which the wrong thing is on screen: SmoothHeight
  // reports the height it is about to move to, and the scroll is put right
  // before any of it is drawn.
  // What the page looked like at the moment of the click. It has to be taken
  // HERE and not in the effect afterwards: React swaps the content during the
  // commit's mutation phase, before any effect runs, and a page that suddenly
  // has 2000 fewer pixels in it gets its scroll position CLAMPED by the browser
  // on the spot. Measure after that and you are measuring a page that has
  // already jumped — which is how the correction came to compute "stay exactly
  // where you are". Nothing has been painted yet at that point, so these two
  // numbers are still what the reader can actually see.
  const catchUp = useRef(null);
  function selectRace(id) {
    const aside = panelRef.current?.querySelector("aside");
    const railTop = aside ? aside.getBoundingClientRect().top : null;
    catchUp.current = {
      scroll: window.scrollY,
      // Only useful while the rail is on screen — on a phone it is a strip that
      // scrolls away with everything else, and pinning the page to where it had
      // got to would be nonsense.
      railTop: railTop != null && railTop >= 0 && railTop < window.innerHeight ? railTop : null,
    };
    setSwitched(true);
    setSelectedId(id);
  }

  // A round switch does not move the page — with one exception, and the
  // exception is why "never scroll" was not quite right either.
  //
  // The panel is as tall as what is in it: 2744px for a 37-car result, 768px
  // for a sign-up card. Read down to the race facts of a finished round, pick
  // an upcoming one, and two thousand pixels vanish from under you. You have
  // not moved, and yet you are looking at the calendar, well past the round you
  // just asked for.
  //
  // The correction runs in the SAME commit as the change, before the browser
  // paints. Doing it on a timer afterwards — the first version waited for the
  // height to settle — meant the page really did drop you at the calendar for a
  // moment and then hauled you back up. Now there is no frame in which the
  // wrong thing is on screen: SmoothHeight reports the height it is about to
  // move to, and the scroll is put right before any of it is drawn.
  const onPanelResize = useCallback(({ to }) => {
    const was = catchUp.current;
    const el = panelRef.current;
    if (!was || !el) return;
    const HEADER = 112; // the rail's sticky top-28
    const aside = el.querySelector("aside");
    const panelTop = el.getBoundingClientRect().top + window.scrollY;
    // What the panel will stand at once the new content has settled: the taller
    // of the two columns. The rail can outlast a short sign-up card, and it is
    // just as much "the panel" for the purpose of having something to look at.
    const asideH = aside ? aside.getBoundingClientRect().height : 0;
    const settledBottom = panelTop + Math.max(asideH, to);
    // Would any of it still be in front of you? Judged against where you WERE,
    // which is what you can still see. A sliver does not count.
    const visible = Math.min(settledBottom, was.scroll + window.innerHeight) - Math.max(panelTop, was.scroll + HEADER);
    if (visible >= 120) return;
    catchUp.current = null;
    // Land so the rounds list does not move. It is stuck somewhere in your view
    // right now and its natural home is the top of the panel, so scrolling to
    // (panel top − where the rail sits) puts it back down exactly where it was:
    // everything else travels, the list does not. scrollIntoView instead aims at
    // the panel's scroll-margin, which sits 24px from where the rail actually
    // sticks, and the list stepped by that much every time.
    //
    // Instant, deliberately. This is a correction, not a journey: it happens
    // before the frame is drawn, so from where you sit the page simply was
    // already there. Gliding would mean showing the wrong place first in order
    // to travel away from it.
    window.scrollTo({ top: Math.max(0, panelTop - (was.railTop ?? HEADER)), behavior: "auto" });
  }, []);

  if (loading)
    return (
      // The shared placeholders wait on their own now; this wrapper is only
      // here for the loose row of round chips between them, which is this
      // page's own shape and has nothing to wait for it.
      <div>
        <PageHeaderSkeleton />
        <div className="defer-in mb-7 flex gap-2 overflow-hidden">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-[52px] w-44 shrink-0 rounded-xl" />
          ))}
        </div>
        <TableSkeleton rows={10} />
      </div>
    );
  // Header stays up on a failed read (the session-type switcher does not: it
  // needs the calendar it just failed to load).
  if (error)
    return (
      <div>
        <PageHeader eyebrow="Schedule & Results" title={seasonHeading} />
        <ErrorBox message={error} onRetry={reload} />
      </div>
    );

  const now = Date.now();
  // Sort/compare by the resolved kickoff (date-only entries fall back to the
  // league's usual start time instead of midnight).
  const withDate = (r) => raceKickoff(r.date)?.getTime() ?? Infinity;
  // Championship rounds (have a number), training sessions and special events,
  // each group in calendar order.
  const rounds = championshipRounds(races);
  const trainings = races.filter((r) => kindOf(r) === "TRAINING").sort((a, b) => withDate(a) - withDate(b));
  const specials = races.filter((r) => kindOf(r) === "SPECIAL").sort((a, b) => withDate(a) - withDate(b));

  // "Next up" = earliest not-yet-completed entry that hasn't clearly finished
  // yet. The live window keeps a running race listed as next up (rather than
  // dropping it the second the lights go out) without pinning an old race
  // whose results simply aren't imported yet.
  const nextEntry = [...races]
    .filter((r) => !r.isCompleted && r.date && withDate(r) + LIVE_WINDOW_MS > now)
    .sort((a, b) => withDate(a) - withDate(b))[0];

  // The ONE list driving both the explorer (rail + detail) above and the
  // calendar grid below — switching tabs changes what both show, together.
  const shown = tab === "rounds" ? rounds : tab === "training" ? trainings : specials;
  const tabLabel = tab === "rounds" ? "Championship rounds" : tab === "training" ? "Training sessions" : "Special events";
  const railLabel = tab === "rounds" ? "Rounds" : tab === "training" ? "Sessions" : "Events";
  // The race currently open in the explorer. Completed -> results table;
  // upcoming -> the UpcomingRacePanel (countdown, circuit map, track record).
  const selectedRace = (races || []).find((r) => r.id === selectedId);
  // The loaded round is deliberately kept on screen while the next one is
  // fetched (a skeleton in its place made everything below jump for a beat).
  // But that is a decision about the TABLE, and the title row above it was
  // caught up in it too: for the moment between the click and the answer, the
  // heading named the round you had just left — click Hockenheim while looking
  // at Watkins Glen and Watkins Glen is what it said. The selection is known
  // the instant you click, so the heading uses that and only the table waits.
  const detailIsStale = !!detail && detail.race.id !== selectedId;
  const head = (detailIsStale && selectedRace) || detail?.race || null;
  // The round title's two view switches, each only when it has something to
  // offer: the session switch (feature / sprint / quali) and table ⇄ lap chart.
  // Worked out up here because the row holding them is left out on phones when
  // neither is there.
  const hasSessionSwitch = !!detail && !detailIsStale && (detail.quali?.length > 0 || !!sprintRaceId || !!div2RaceId);
  const hasLapSwitch =
    !!detail &&
    !detailIsStale &&
    ((shownSession === "race" && !!detail.race?.hasLapChart) ||
      (shownSession === "sprint" && sprint.raceId === sprintRaceId && !!sprint.data?.race?.hasLapChart) ||
      (shownSession === "div2" && div2.raceId === div2RaceId && !!div2.data?.race?.hasLapChart));

  // The round's highlights cut, if the admin pasted one. A YouTube link gets an
  // id and plays on the page; anything else keeps its link and opens in a tab.
  const highlightsUrl = detail?.race?.highlightsUrl || null;
  const highlightsVideoId = youtubeId(highlightsUrl);

  // A round opened from the address bar (?race=<id>) is its own page as far as a
  // Switching tabs re-points the explorer at a sensible race of the NEW type —
  // same heuristic as the initial pick (most recent completed, else next
  // upcoming, else just the first one) — so the rail and detail panel always
  // land on something relevant instead of staying on the old tab's selection.
  function selectTab(next) {
    setTab(next);
    const list = next === "rounds" ? rounds : next === "training" ? trainings : specials;
    const last = [...list].reverse().find((r) => r.isCompleted);
    const nextUp = list.find((r) => !r.isCompleted);
    setSelectedId((last || nextUp || list[0])?.id ?? null);
  }

  // The session-type switch drives BOTH the explorer below (rail + detail) and
  // the calendar grid further down, so picking a type shows every view of it.
  // It is drawn twice: in the desktop header's top-right corner, and on phones
  // beside the short title (see below), where the labels shorten to fit.
  const sessionSwitch = (wrapClassName, btnClassName) => (
    <SlidingTabs
      wrapClassName={wrapClassName}
      btnClassName={btnClassName}
      items={[
        { key: "rounds", label: <><span className="sm:hidden">Rounds</span><span className="hidden sm:inline">Championship</span><span className="ml-1.5 opacity-70">{rounds.length}</span></> },
        // Training sessions get their own clearly-labelled group — the tab
        // only appears once a session is scheduled, so a league without
        // trainings keeps today's two-tab page.
        ...(trainings.length > 0
          ? [{
              key: "training",
              label: (
                <>
                  <span className="sm:hidden">Training</span>
                  <span className="hidden sm:inline">Training / Sessions</span>
                  <span className="ml-1.5 opacity-70">{trainings.length}</span>
                </>
              ),
            }]
          : []),
        {
          key: "se",
          label: (
            <>
              <span className="sm:hidden">Special</span>
              <span className="hidden sm:inline">Special Events</span>
              <span className="ml-1.5 opacity-70">{specials.length}</span>
            </>
          ),
        },
      ]}
      value={tab}
      onChange={selectTab}
    />
  );

  return (
    // The one public page that arrived with no entrance at all: header, round
    // rail and detail panel simply appeared. Only the lower half (calendar grid)
    // was ever animated.
    <div className="content-in space-y-4 sm:space-y-12">
      {/* Phones get a compact head: a short title with the session switch on
          the same row (it drops under the title only when a third tab will not
          fit), so the rounds and the results start about 140px higher. From
          sm up it is the full header with the switch in its corner.
          The two sit in ONE block: the page's space-y counts a display:none
          sibling as a sibling, so the desktop header carried a 48px top margin
          for the hidden phone one and the whole page sat lower than the
          other pages. */}
      <div>
      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2 sm:hidden">
        <div className="min-w-0">
          <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-eyebrow">
            {seasonName || "Schedule & Results"}
          </div>
          <h1 className="font-display text-2xl font-extrabold uppercase leading-none tracking-tight text-dark">Races</h1>
        </div>
        {sessionSwitch(
          "inline-flex shrink-0 rounded-lg border border-border bg-card p-0.5",
          "whitespace-nowrap px-2.5 py-1 text-xs"
        )}
      </div>
      <div className="hidden sm:block">
        <PageHeader
          eyebrow="Schedule & Results"
          title={seasonHeading}
          right={sessionSwitch("inline-flex rounded-xl border border-border bg-card p-1", "whitespace-nowrap px-4 py-2 text-sm")}
        />
      </div>
      </div>

      {/* Results explorer: race list (left), and on the right the selected
          race's results (completed) or sign-up + info (upcoming) — for
          whichever session type is picked above. */}
      {/* scroll-mt-28, not 24, and the number is not free: the rail beside it
          is sticky at top-28 (112px). Landing the panel at 96px put its top —
          and the rail's, they share a document position — 16px above where the
          rail was stuck, so the rounds list nudged sideways out of place every
          time the page caught up. Matching the two means the rail is already
          exactly where it ends up, and does not move at all. */}
      {/* No entrance of its own: it used to rise and fade in by itself, so the
          results card popped up empty first and only then did the drivers
          deal in. It now arrives with the page, and the rounds on the rail
          and the drivers in the card are what move. */}
      <div ref={panelRef} className="scroll-mt-28">
        {shown.length > 0 ? (
          // minmax(0,…) keeps the wide results table from stretching the
          // column (and the whole page) past the viewport on phones
          <div className="grid grid-cols-1 gap-3 sm:gap-5 lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[17rem_minmax(0,1fr)]">
            {/* race list — horizontal on phones, vertical sidebar from lg up */}
            {/* The tour points at the rounds list, not at the whole explorer:
                a spotlight the size of the viewport dims nothing and singles
                out nothing, and this is the part you actually operate. */}
            <aside data-tour="race-rounds" className="lg:sticky lg:top-28 lg:self-start">
              {/* The label row shares the exact height of the round header on
                  the right (h-8 title line + mb-4), so the first round button
                  and the results table start flush on one line. */}
              <h3 className="mb-4 hidden h-8 items-center font-mono text-[11px] font-bold uppercase tracking-widest text-light lg:flex">
                {railLabel}
              </h3>
              <RoundRail races={shown} selectedId={selectedId} onSelect={selectRace} signupIds={signupIds} />
            </aside>

            {/* selected race: results for completed rounds, sign-up + driver
                market for rounds that haven't been run yet. SmoothHeight so the
                calendar underneath is carried between the two rather than cut:
                a 37-row result and a sign-up panel are 1939px apart, and that
                was happening in one frame. */}
            {/* Only a pick on the rail glides; the panel's first content
                takes its height at once (see SmoothHeight's `animate`). */}
            <SmoothHeight className="min-w-0" onChange={onPanelResize} animate={switched}>
              {selectedRace && !selectedRace.isCompleted ? (
                /* Keyed on the race so switching rounds REMOUNTS the panel. Its
                   track history (and with it the outline's admin-set rotation)
                   is fetched per track, and without the remount the new round
                   rendered for a frame against the previous round's answer —
                   which is how a circuit the admin had turned appeared upright
                   first and then span into place. */
                <>
                {/* The rail's label row is h-8 + mb-4 and the results view has
                    a round title of exactly that height, which is what makes
                    the first round button and the results card start on one
                    line. This branch had no such row, so its card sat 48px
                    above the first button — measured, both before and after the
                    entrance animation settles. Reserved here so the two columns
                    line up whichever round is picked. lg only: below that the
                    rail is a horizontal strip and there is nothing to line up
                    with. */}
                <div aria-hidden="true" className="mb-4 hidden h-8 lg:block" />
                {/* The wrapper carries the swap fade (.round-swap); the key on
                    the panel inside is what remounts it, and is kept. */}
                <div key={selectedRace.id} className={switched ? "round-swap" : undefined}>
                  <UpcomingRacePanel
                    key={selectedRace.id}
                    race={selectedRace}
                    ev={eventById.get(selectedRace.id) || null}
                    canSignUp={signupIds.has(selectedRace.id)}
                  />
                </div>
                </>
              ) : (
                <>
                  {/* The previous round's table stays up while the next one
                      loads (slightly dimmed) — swapping in a shorter skeleton
                      made everything below jump up for a beat on each switch. */}
                  {/* First load: the card is there from the start, empty, and
                      the drivers deal into it once the result arrives. A
                      skeleton held back to avoid a flash meant a blank beat,
                      then the card popping in, then the rows. */}
                  {/* From the very first paint, not only once the request is
                      out: the page is on screen a moment before that. */}
                  {!detail && !detailError && (
                    <div aria-hidden="true">
                      <div className="mb-3 flex h-8 items-center sm:mb-4">
                        <Skeleton className="h-6 w-48 max-w-[60%]" />
                      </div>
                      <ResultsShell count={selectedRace?.resultCount} />
                    </div>
                  )}
                  {detailError && !detailLoading && <ErrorBox message={detailError} />}
                  {detail && (
                    // Not keyed on the round: the card stays up across a switch and
                    // only its rows are swapped (see RaceResults). What below it
                    // belongs to one round is keyed on its own.
                    <div className={detailLoading ? "opacity-60 transition-opacity" : "transition-opacity"}>
                      <div className="mb-3 sm:mb-4">
                        {/* One row from sm up. On phones the title shares its
                            line with the date and the actions, which shrink to
                            icons there; when a long track name leaves them no
                            room they wrap under it rather than cut it to
                            "R12 I…". */}
                        {/* With the two division boxes the controls are
                            taller and wider: no fixed height, and they wrap
                            under the title until the screen is wide enough
                            for both on one line. */}
                        <div
                          className={`flex flex-wrap items-center gap-x-3 gap-y-2 ${
                            hasSessionSwitch && div2RaceId
                              ? // On one line with the division switch, the
                                // title and its buttons line up with the Race |
                                // Quali buttons, not with the middle of the
                                // block that has the division names on top.
                                "xl:flex-nowrap xl:items-end"
                              : "sm:h-8 sm:flex-nowrap"
                          }`}
                        >
                          {/* Flag and title stay together: a long track name
                              truncates beside its flag instead of leaving the
                              flag alone on a line above it. */}
                          <div className="flex min-w-0 max-w-full items-center gap-3">
                            {flagFor(head.track, head.country) && (
                              <Flag
                                code={flagFor(head.track, head.country).country}
                                title={flagFor(head.track, head.country).countryName}
                                w={26}
                                h={19}
                              />
                            )}
                            <h2 className="min-w-0 truncate font-display text-xl font-extrabold uppercase tracking-tight text-dark sm:text-2xl">
                              {head.number != null && <span className="text-light">R{head.number}</span>} {head.track}
                            </h2>
                          </div>
                          {/* The date, on phones: beside the title instead of on
                              a line of its own under the actions. */}
                          {head.date && (
                            <span
                              className="ml-auto font-mono text-[11px] font-semibold tabular-nums text-light sm:hidden"
                              title={fmtRaceTime(head.date)}
                            >
                              {fmtRaceDate(head.date)}
                            </span>
                          )}
                          {/* What you can DO with this round, grouped together
                              on the left: watch the highlights, rewatch the
                              race, report an incident. On phones they are icon
                              buttons at the end of the title line (the label
                              stays for screen readers). */}
                          <span
                            className={`flex items-center gap-1.5 sm:shrink-0 sm:gap-3 ${
                              hasSessionSwitch && div2RaceId ? "xl:mb-0.5" : ""
                            }`}
                          >
                            {/* Your recap of this round, read again. The button
                                decides for itself whether it is for you. */}
                            {/* On the Division 2 tab it is that race's recap. */}
                            <RaceRecapButton
                              iconOnPhone
                              raceId={(shownSession === "div2" || shownSession === "div2quali") && div2RaceId ? div2RaceId : selectedId}
                              session={shownSession}
                              ready={!detailIsStale && !!detail?.race?.isCompleted && (detail?.results?.length || 0) > 0}
                            />
                            {/* The night's highlights, pasted in the admin's
                                race details. A YouTube cut folds out into the
                                player below (nothing is loaded from YouTube
                                until it does); any other link opens where it
                                lives. No link, no button. */}
                            {!detailIsStale && highlightsUrl && (
                              highlightsVideoId ? (
                                <button
                                  type="button"
                                  onClick={() => setShowHighlights((v) => !v)}
                                  aria-expanded={showHighlights}
                                  title="Watch the highlights of this round"
                                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1.5 font-mono text-[11px] font-bold uppercase tracking-wider sm:px-2.5 sm:py-1 transition ${
                                    showHighlights
                                      ? "border-brand bg-brand/10 text-dark"
                                      : "border-border bg-card text-medium hover:border-brand/60 hover:text-dark"
                                  }`}
                                >
                                  <HighlightsIcon />
                                  <span className="max-sm:sr-only">Highlights</span>
                                </button>
                              ) : (
                                <a
                                  href={highlightsUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  title="Watch the highlights of this round"
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2 py-1.5 font-mono text-[11px] font-bold uppercase tracking-wider sm:px-2.5 sm:py-1 text-medium transition hover:border-brand/60 hover:text-dark"
                                >
                                  <HighlightsIcon />
                                  <span className="max-sm:sr-only">Highlights</span>
                                </a>
                              )
                            )}
                            {/* Reporting an incident from the round you are
                                looking at. It opens the same panel as the
                                button in the corner, with this race already
                                chosen — the one thing a driver would otherwise
                                have to pick out of a list of forty. On the
                                Sprint tab that is the sprint: it is a race of
                                its own with its own contacts, and a report
                                filed from its table is about it. */}
                            {REPORTS_OPEN_TO_MEMBERS && (
                            <Link
                              to={reportsPath({
                                nw: true,
                                raceId: shownSession === "sprint" && sprintRaceId ? sprintRaceId : head.id,
                              })}
                              title="Report an incident from this round to the stewards"
                              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2 py-1.5 font-mono text-[11px] font-bold uppercase tracking-wider sm:px-2.5 sm:py-1 text-medium transition hover:border-brand/60 hover:text-dark"
                            >
                              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 text-brand" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M5 21V4M5 4h11l-1.6 3.5L16 11H5" />
                              </svg>
                              <span className="max-sm:sr-only">Report</span>
                            </Link>
                            )}
                            {/* replay of this round, registered in the admin Downloads tab */}
                            {!detailIsStale && detail.race.replayDownloadId && (
                              <Link
                                to={`/downloads?dl=${detail.race.replayDownloadId}`}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2 py-1.5 font-mono text-[11px] font-bold uppercase tracking-wider sm:px-2.5 sm:py-1 text-medium transition hover:border-brand/60 hover:text-dark"
                                title="Rewatch this race: opens the replay in the downloads"
                              >
                                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 text-brand" fill="currentColor" aria-hidden="true">
                                  <path d="M8 5.5v13l11-6.5-11-6.5z" />
                                </svg>
                                <span className="max-sm:sr-only">Replay</span>
                              </Link>
                            )}
                          </span>
                          {/* Pushes the switch and the date to the right edge,
                              away from the buttons. Desktop only: on phones the
                              switches are on a line of their own. */}
                          <span className="hidden flex-1 sm:block" />
                          {/* The two view switches — neither is an action on
                              the round, they are ways of looking at the table
                              underneath, so they sit on the right with the date
                              rather than in among the buttons. Each appears
                              only when it has something to offer: a lap chart
                              on file, an imported qualifying. */}
                          {/* On phones the group is a full-width line of its
                              own, the switches packed left (the date is up on
                              the title line there), and the line is left out
                              when neither switch is offered. Deliberately not
                              justify-between: the
                              view switch comes and goes with the session
                              (below), and with three items spread across the
                              line the session switch floated to the middle on
                              the Feature tab and jumped to the left edge on
                              the Sprint and Quali tabs — under the thumb that
                              had just pressed it. */}
                          <span
                            className={`${
                              hasSessionSwitch || hasLapSwitch ? "flex" : "hidden sm:flex"
                            } w-full flex-wrap gap-3 sm:flex-nowrap ${
                              hasSessionSwitch && div2RaceId
                                ? // The division names sit above the Race |
                                  // Quali buttons, so centring on the whole
                                  // block put Table | Lap by lap half a label
                                  // higher than the buttons beside it. Down to
                                  // the bottom edge instead: in line with them.
                                  "items-end xl:w-auto xl:shrink-0"
                                : "items-center sm:w-auto sm:shrink-0"
                            }`}
                          >
                            {/* Two switches, one job each: the session switch
                                picks which classification of the evening, the
                                table ⇄ lap chart switch picks how to look at
                                it. The session switch is the one that is
                                always there (when the round has more than one
                                session), so it is the anchor: first on the
                                phone, where the left edge never moves, and
                                next to the date on a desktop, where the
                                right-aligned group grows leftwards and only
                                the OUTER item shifts. The view switch takes
                                the spot that is allowed to come and go. */}
                            {hasSessionSwitch &&
                              (div2RaceId ? (
                                // Two fields on the evening: a box per
                                // division, each with its own Race | Quali,
                                // so "Quali" never leaves you guessing whose.
                                <DivisionBoxes
                                  className="order-1 sm:order-2"
                                  groups={[
                                    {
                                      div: 1,
                                      label: "Div 1",
                                      items: [
                                        { key: "race", label: sprintRaceId ? "Feature" : "Race" },
                                        ...(sprintRaceId ? [{ key: "sprint", label: "Sprint" }] : []),
                                        ...(detail.quali?.length > 0 ? [{ key: "quali", label: "Quali" }] : []),
                                      ],
                                    },
                                    {
                                      div: 2,
                                      label: "Div 2",
                                      items: [
                                        { key: "div2", label: "Race" },
                                        ...(div2HasQuali ? [{ key: "div2quali", label: "Quali" }] : []),
                                      ],
                                    },
                                  ]}
                                  value={shownSession}
                                  onChange={pickSession}
                                />
                              ) : (
                                <SlidingTabs
                                  className="order-1 shrink-0 sm:order-2"
                                  wrapClassName="inline-flex rounded-lg border border-border bg-card p-0.5"
                                  btnClassName="px-2.5 py-1 text-[11px]"
                                  pillClassName="rounded-md bg-brand shadow"
                                  items={[
                                    // With a sprint on file the evening has two
                                    // races, in the order the league runs them:
                                    // the feature first, then the sprint.
                                    { key: "race", label: sprintRaceId ? "Feature" : "Race" },
                                    ...(sprintRaceId ? [{ key: "sprint", label: "Sprint" }] : []),
                                    ...(detail.quali?.length > 0 ? [{ key: "quali", label: "Quali" }] : []),
                                  ]}
                                  value={shownSession}
                                  onChange={pickSession}
                                />
                              ))}
                            {/* Table ⇄ lap chart. For the feature race and for
                                the sprint (a qualifying classification has no
                                laps to plot), and only where that race was
                                archived with its raw result file —
                                hasLapChart, a directory listing on the
                                server, not a promise the chart can't keep. The
                                sprint's answer comes with its own results, so
                                its switch appears once those have loaded. */}
                            {hasLapSwitch && (
                              <SlidingTabs
                                className="order-2 shrink-0 sm:order-1"
                                wrapClassName="inline-flex rounded-lg border border-border bg-card p-0.5"
                                btnClassName="px-2.5 py-1 text-[11px]"
                                pillClassName="rounded-md bg-brand shadow"
                                items={[
                                  { key: "table", label: "Table" },
                                  { key: "chart", label: "Lap by lap" },
                                ]}
                                value={view}
                                onChange={setView}
                              />
                            )}
                            {head.date && (
                              <span
                                className={`order-3 ml-auto hidden text-right font-mono text-sm font-semibold tabular-nums text-light sm:block ${
                                  hasSessionSwitch && div2RaceId ? "mb-1" : ""
                                }`}
                                title={fmtRaceTime(head.date)}
                              >
                                {fmtDate(head.date)}
                              </span>
                            )}
                          </span>
                        </div>
                        {!detailIsStale && !detail.race.hasPositions && (
                          <p className="mt-1 text-sm text-light">
                            Historical round: points only, the finishing positions were not recorded.
                          </p>
                        )}
                      </div>
                      {/* The highlights, folded out above the classification:
                          the button is right there, and a video that opened
                          below the table would be watched by nobody. Still a
                          still image until it is clicked (VideoEmbed), so a
                          visitor who never presses play never meets YouTube. */}
                      {showHighlights && highlightsVideoId && (
                        <div className="pop-in mb-4 overflow-hidden rounded-xl border border-border">
                          <VideoEmbed videoId={highlightsVideoId} title={`${head.track} highlights`} />
                        </div>
                      )}
                      {/* While a DIFFERENT round is loading, a placeholder cut
                          to that round's size — resultCount comes with the
                          calendar, so the panel already knows how tall the
                          table it is waiting for will be.
                          The stale round's own table used to stay up instead,
                          which held the height steady between two completed
                          rounds and fell apart everywhere else: coming from an
                          upcoming round there was nothing to hold, so the panel
                          collapsed to an empty table header, the calendar rode
                          up into the gap, and the results shoved it back down a
                          moment later. A placeholder sized for where you are
                          GOING does both jobs. */}
                      {detailIsStale ? (
                        // The same card, emptied: the background stays where
                        // it is and only the drivers go, then the new ones
                        // deal in. A shimmering skeleton that faded in late
                        // made the whole card vanish and come back.
                        <ResultsShell count={selectedRace?.resultCount} />
                      ) : shownSession === "sprint" ? (
                        sprint.loading || sprint.raceId !== sprintRaceId ? (
                          <div className="px-5 py-10 text-center text-sm text-light">Reading the sprint…</div>
                        ) : sprint.error ? (
                          <div className="px-5 py-10 text-center text-sm text-bad">{sprint.error}</div>
                        ) : sprint.data?.results?.length ? (
                          view === "chart" && sprint.data.race?.hasLapChart ? (
                            lapPanel
                          ) : (
                            <RaceResults race={sprint.data.race} results={sprint.data.results} session="race" />
                          )
                        ) : (
                          <div className="px-5 py-10 text-center text-sm text-light">
                            The sprint classification hasn&apos;t been imported yet.
                          </div>
                        )
                      ) : shownSession === "div2" || shownSession === "div2quali" ? (
                        div2.loading || div2.raceId !== div2RaceId ? (
                          <div className="px-5 py-10 text-center text-sm text-light">Reading Division 2…</div>
                        ) : div2.error ? (
                          <div className="px-5 py-10 text-center text-sm text-bad">{div2.error}</div>
                        ) : div2.data?.results?.length ? (
                          view === "chart" && div2.data.race?.hasLapChart ? (
                            lapPanel
                          ) : (
                            <RaceResults
                              race={div2.data.race}
                              results={div2.data.results}
                              quali={div2.data.quali}
                              session={shownSession === "div2quali" ? "quali" : "race"}
                            />
                          )
                        ) : (
                          <div className="px-5 py-10 text-center text-sm text-light">
                            The Division 2 result hasn&apos;t been imported yet.
                          </div>
                        )
                      ) : view === "chart" && shownSession === "race" && detail.race?.hasLapChart ? (
                        lapPanel
                      ) : (
                        <RaceResults
                          race={detail.race}
                          results={detail.results}
                          quali={detail.quali}
                          session={shownSession}
                          carClass={carClass}
                          onClassChange={setCarClass}
                        />
                      )}
                      {/* The facts belong to the feature race — under the
                          sprint's table they would caption the wrong result. */}
                      {!detailIsStale && detail.race.hasPositions && shownSession !== "sprint" && shownSession !== "div2" && shownSession !== "div2quali" && (
                        <ClassFacts race={detail.race} results={detail.results} quali={detail.quali} carClass={carClass} />
                      )}
                      {/* What the news desk wrote about the round, between
                          the facts and the photos. */}
                      {!detailIsStale && <RaceNews key={`news-${detail.race.id}`} articles={detail.news} />}
                      {/* The night's photos, last: the classification is what
                          people come for, the gallery is what they stay for. */}
                      {!detailIsStale && <RaceGallery key={`gallery-${detail.race.id}`} photos={detail.photos} title={detail.race.track} />}
                    </div>
                  )}
                </>
              )}
            </SmoothHeight>
          </div>
        ) : (
          <div className="card p-8 text-center text-medium">
            {tab === "rounds"
              ? "No championship rounds scheduled yet."
              : tab === "training"
                ? "No training sessions scheduled."
                : "No special events scheduled."}
          </div>
        )}
      </div>

      {/* Full calendar — same session type as the explorer above (one shared
          switcher drives both), just as an at-a-glance grid instead of one
          race at a time. `cv-auto`: it sits below the results, off screen
          when the page opens, so the browser leaves its layout until it is
          scrolled to (see index.css). */}
      <div className="reveal cv-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="section-title">Calendar · {tabLabel}</h3>
          {/* The feed carries the whole season, every session type, so it sits
              with the calendar grid rather than inside one tab's group. */}
          <CalendarSubscribe season={season} slug={slug} />
        </div>
        <div className="cascade grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((r, i) => (
            <RaceCard
              key={r.id}
              r={r}
              index={Math.min(i, 14)}
              isNext={nextEntry && r.id === nextEntry.id}
              selected={r.id === selectedId}
              onSelect={selectRace}
            />
          ))}
          {shown.length === 0 && (
            <div className="card col-span-full p-8 text-center text-medium">
              {tab === "rounds"
                ? "No championship rounds scheduled yet."
                : tab === "training"
                  ? "No training sessions scheduled."
                  : "No special events scheduled."}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
