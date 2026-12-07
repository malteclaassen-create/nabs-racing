import { Fragment, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { StatusPill, Rank, TierBadge, SafetyCarBadge, NoData } from "./ui.jsx";
import Flag from "./Flag.jsx";
import TeamLogo from "./TeamLogo.jsx";
import { TyreBadge } from "./TyreStrategy.jsx";
import { tyreCompound } from "../data/liveTiming.js";
import { countryFor } from "../data/driverCountries.js";
import { fmtDuration, fmtGap } from "../utils/raceDuration.js";
import { fmtLap, isLapTime, NO_VALUE } from "../utils/format.js";
import SlidingTabs from "./SlidingTabs.jsx";
import { classTabs, shownClass, classSlice } from "../utils/raceClasses.mjs";

// Small "?" help marker with a hover tooltip (native title).
function Help({ text }) {
  return (
    <span
      title={text}
      className="ml-1 inline-flex h-3.5 w-3.5 cursor-help items-center justify-center rounded-full border border-light/50 text-[9px] font-bold text-light"
    >
      ?
    </span>
  );
}

// A plausible lap time (AC stores a huge sentinel for "no lap set").
const isLap = isLapTime;

// milliseconds -> "1:20.027"

// Qualifying classification table — deliberately the same visual language as
// the race table (same row rhythm, colours, type sizes, cascade entrance):
// Pos | Driver | Team | Time | Gap (to pole). Entrants without a roster match
// (qualified but never raced/registered) render under their AC name, unlinked.
// Sectors as m:ss.mmm would be noise — quali sectors read best as ss.mmm.
function fmtSector(ms) {
  if (ms == null || !isFinite(ms) || ms <= 0) return null;
  const s = Math.floor(ms / 1000);
  return `${s}.${String(ms % 1000).padStart(3, "0")}`;
}

// The result cards have no heading of their own: the round's title sits right
// above them and the column heads start the table. What the heading used to
// carry on the side, that gaps include time penalties, sits under it.
function PenaltyNote({ text }) {
  return <p className="border-t border-border px-4 py-2.5 font-mono text-[11px] text-light md:px-5">{text}</p>;
}

// Within this much of the session's best sector a split counts as "on the
// pace" and shows green in the phone list.
const NEAR_BEST_SECTOR_MS = 100;

// Qualifying on a phone: the same row list as the race. Position, team colour,
// flag and name (Pole on P1), then the lap's three sectors as a strip — purple
// where it was the fastest split of the session, green within a tenth of it —
// and on the right the lap time over the gap to pole.
function MobileQuali({ rows, hasSectors, bestSector, rowsKey }) {
  return (
    <div className="card overflow-hidden md:hidden">
      <ol key={rowsKey} className="cascade">
        {rows.map((r, i) => {
          const pole = r.position === 1 && isLap(r.bestLapMs);
          const lap = fmtLap(r.bestLapMs);
          const sectors = Array.isArray(r.sectors) && r.sectors.some((v) => v > 0) ? r.sectors : null;
          return (
            <li
              key={`${r.position}-${r.name}`}
              style={{ "--i": Math.min(i, 16) }}
              className={`flex items-center gap-2.5 px-3.5 py-3.5 ${i === rows.length - 1 ? "" : "border-b border-border"} ${pole ? "bg-brand/10" : ""}`}
            >
              <span className="shrink-0">
                {r.position <= 3 ? (
                  <Rank position={r.position} />
                ) : (
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-brand/10 font-display text-sm font-black tabular-nums text-dark">
                    {r.position}
                  </span>
                )}
              </span>
              <span
                className="w-1 shrink-0 self-stretch rounded-full"
                style={{ backgroundColor: r.team?.color || "var(--c-border)" }}
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="flex min-w-0 items-center gap-2">
                    {r.driverId && <Flag code={countryFor(r.driverId, r.country)} />}
                    {r.driverId ? (
                      <Link
                        to={`/drivers/${r.driverId}`}
                        className="truncate font-display text-base font-bold uppercase tracking-tight text-dark"
                      >
                        {r.name}
                      </Link>
                    ) : (
                      <span className="truncate font-display text-base font-bold uppercase tracking-tight text-dark">{r.name}</span>
                    )}
                  </span>
                  {pole && (
                    <span className="pill bg-purple-500/15 text-fl" title="Pole position">
                      Pole
                    </span>
                  )}
                  {r.role === "safety" && <SafetyCarBadge compact />}
                </div>
                {hasSectors && sectors && (
                  <div className="mt-2 flex max-w-[13rem] gap-1" aria-label={`Sectors ${sectors.map(fmtSector).filter(Boolean).join(", ")}`}>
                    {[0, 1, 2].map((si) => {
                      const v = sectors[si];
                      const best = bestSector[si];
                      const tone =
                        !(v > 0) || best == null
                          ? "bg-surface2"
                          : v === best
                            ? "bg-fl"
                            : v - best <= NEAR_BEST_SECTOR_MS
                              ? "bg-ok"
                              : "bg-faint opacity-50";
                      return <span key={si} className={`h-1.5 flex-1 rounded-full ${tone}`} title={fmtSector(v) || undefined} />;
                    })}
                  </div>
                )}
              </div>
              <div className="shrink-0 text-right font-mono tabular-nums leading-tight">
                <div className={`text-sm ${pole ? "font-bold text-fl" : "text-dark"}`}>{lap || <NoData label="no lap set" />}</div>
                {lap && (
                  <div className="mt-1 text-xs text-light">{pole ? "pole" : r.gapMs != null ? fmtGap(r.gapMs) : null}</div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {hasSectors && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-4 py-2.5 font-mono text-[11px] text-light">
          <span className="flex items-center gap-1.5"><span className="h-1.5 w-3 rounded-full bg-fl" /> Fastest sector</span>
          <span className="flex items-center gap-1.5"><span className="h-1.5 w-3 rounded-full bg-ok" /> Within 0.1s</span>
        </div>
      )}
    </div>
  );
}

function QualiTable({ rows, rowsKey }) {
  // Sector columns only exist when the import carried them (older blobs
  // don't). The field's best time in each sector is tinted purple.
  const hasSectors = rows.some((r) => Array.isArray(r.sectors));
  const bestSector = [0, 1, 2].map((i) => {
    const vals = rows.map((r) => r.sectors?.[i]).filter((v) => v > 0);
    return vals.length ? Math.min(...vals) : null;
  });
  return (
    <>
    <MobileQuali rows={rows} hasSectors={hasSectors} bestSector={bestSector} rowsKey={rowsKey} />
    {/* From md up the full table; phones get the row list above. */}
    <div className="card hidden overflow-hidden md:block">
      {/* overflow-y-hidden: a box that scrolls sideways cannot leave the
          other axis visible (it computes to auto), and the rows rising in from
          just below their slots flashed a vertical scrollbar while they did. */}
      <div className="overflow-x-auto overflow-y-hidden">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-border bg-surface2/50 text-left font-mono text-[11px] font-bold uppercase tracking-wider text-light">
              <th className="w-14 px-3 py-3 text-center">Pos</th>
              <th className="px-3 py-3">Driver</th>
              <th className="hidden px-3 py-3 sm:table-cell">Team</th>
              {hasSectors && <th className="hidden px-3 py-3 text-right lg:table-cell">S1</th>}
              {hasSectors && <th className="hidden px-3 py-3 text-right lg:table-cell">S2</th>}
              {hasSectors && <th className="hidden px-3 py-3 text-right lg:table-cell">S3</th>}
              <th className="hidden px-3 py-3 text-right md:table-cell">Time</th>
              <th className="hidden px-3 py-3 text-right md:table-cell">Gap</th>
            </tr>
          </thead>
          {/* cascade: rows rise in one after another, like the race table */}
          <tbody key={rowsKey} className="cascade">
            {rows.map((r, i) => {
              const pole = r.position === 1 && isLap(r.bestLapMs);
              return (
                <tr
                  key={`${r.position}-${r.name}`}
                  style={{ "--i": Math.min(i, 16) }}
                  className="border-b border-border transition odd:bg-surface2/30 last:border-0 hover:bg-surface2"
                >
                  <td className="px-3 py-3.5 text-center">
                    <Rank position={r.position} />
                  </td>
                  <td className="px-3 py-3.5">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span
                          className="h-7 w-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: r.team?.color || "var(--c-border)" }}
                        />
                        {r.driverId ? (
                          <Link
                            to={`/drivers/${r.driverId}`}
                            className="font-display text-base font-bold uppercase tracking-tight text-dark transition hover:text-brand"
                          >
                            {r.name}
                          </Link>
                        ) : (
                          <span className="font-display text-base font-bold uppercase tracking-tight text-dark">
                            {r.name}
                          </span>
                        )}
                        {r.driverId && <Flag code={countryFor(r.driverId, r.country)} />}
                      </span>
                      {r.role === "safety" && <SafetyCarBadge compact />}
                      {pole && (
                        <span className="pill bg-purple-500/15 text-fl" title="Pole position">
                          Pole
                        </span>
                      )}
                    </div>
                    {/* phones: the lap time as a sub-line, like the race time */}
                    {isLap(r.bestLapMs) && (
                      <div className="mt-1 pl-4 font-mono text-xs tabular-nums text-light md:hidden">
                        {fmtLap(r.bestLapMs)}
                        {r.gapMs != null ? ` (${fmtGap(r.gapMs)})` : ""}
                      </div>
                    )}
                  </td>
                  <td className="hidden px-3 py-3.5 sm:table-cell">
                    {r.team ? (
                      <Link to={`/teams/${r.team.id}`} className="inline-flex transition hover:opacity-80">
                        <TeamLogo
                          id={r.team.id}
                          name={r.team.name}
                          color={r.team.color}
                          logoUrl={r.team.logoUrl}
                          size={20}
                          showName
                          nameClassName="truncate text-sm text-medium"
                        />
                      </Link>
                    ) : (
                      <NoData className="font-mono" />
                    )}
                  </td>
                  {hasSectors &&
                    [0, 1, 2].map((si) => {
                      const v = r.sectors?.[si];
                      const isBest = v != null && bestSector[si] != null && v === bestSector[si];
                      // Same reading as the phone strip: purple for the
                      // session's best split, green within a tenth of it.
                      const near = !isBest && v > 0 && bestSector[si] != null && v - bestSector[si] <= NEAR_BEST_SECTOR_MS;
                      return (
                        <td
                          key={si}
                          className="hidden px-3 py-3.5 text-right font-mono text-sm tabular-nums lg:table-cell"
                          title={isBest ? "Fastest sector of the session" : near ? "Within 0.1s of the fastest sector" : undefined}
                        >
                          {fmtSector(v) ? (
                            <span
                              className={`inline-block rounded-md px-1.5 py-0.5 ${
                                isBest ? "bg-fl/15 font-bold text-fl" : near ? "bg-ok/10 font-semibold text-ok" : "text-light"
                              }`}
                            >
                              {fmtSector(v)}
                            </span>
                          ) : (
                            <NoData />
                          )}
                        </td>
                      );
                    })}
                  <td
                    className={`hidden px-3 py-3.5 text-right font-mono text-sm tabular-nums md:table-cell ${
                      pole ? "font-bold text-fl" : "text-medium"
                    }`}
                  >
                    {fmtLap(r.bestLapMs) || <NoData label="no lap set" />}
                  </td>
                  <td className="hidden px-3 py-3.5 text-right font-mono text-sm tabular-nums text-medium md:table-cell">
                    {r.gapMs != null ? fmtGap(r.gapMs) : <NoData />}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
    </>
  );
}

// The race in one thin strip: every stint a segment as long as its laps, in
// its compound's colour, with a hair of gap where the car pitted. The strip is
// scaled to the longest race in the field, so a retirement or a lapped car
// visibly runs short. Medium (and any other near-white compound) gets a faint
// outline, or it would vanish into a light card.
//
// Hovering the strip opens the strategy card under it: every stint with its
// compound, laps, share of the race and the laps it covered, the one under
// the pointer highlighted (styles: .stint-bar / .stint-card in index.css). The
// card lives in a portal, fixed to the viewport, because the table's scroll
// box would clip anything that reaches out of a row.
const STINT_ROW_PX = 36;

function StintBar({ stints, totalLaps }) {
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(null); // stint under the pointer (null over the unused rest)
  const [place, setPlace] = useState(null); // { x, y, above } for the card
  const barRef = useRef(null);
  const trackRef = useRef(null);

  let acc = 0;
  const segs = stints.map((s) => {
    const laps = s.laps || 0;
    const seg = { t: tyreCompound(s.tyre), laps, from: acc + 1, to: acc + laps };
    acc += laps;
    return seg;
  });
  const scale = Math.max(totalLaps || 0, acc, 1);
  const rest = Math.max(0, (totalLaps || acc) - acc);
  const stops = segs.length - 1;
  const lapsWord = (n) => `${n} ${n === 1 ? "lap" : "laps"}`;

  // A fixed card would stay put while the page scrolls away under it.
  useEffect(() => {
    if (!open) return undefined;
    const close = () => setOpen(false);
    window.addEventListener("scroll", close, { capture: true, passive: true });
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, { capture: true });
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const show = () => {
    const bar = barRef.current.getBoundingClientRect();
    const track = trackRef.current.getBoundingClientRect();
    // header + rows + padding; open above when it would run off the bottom
    const cardH = 48 + segs.length * STINT_ROW_PX + 12;
    const above = track.bottom + 12 + cardH > window.innerHeight;
    setPlace({ x: bar.left + bar.width / 2, y: above ? track.top - 12 : track.bottom + 12, above });
    setOpen(true);
  };

  return (
    <span
      ref={barRef}
      className={`stint-bar ${open ? "is-open" : ""} ${open && on != null ? "is-picking" : ""}`}
      onMouseEnter={show}
      onMouseLeave={() => {
        setOpen(false);
        setOn(null);
      }}
      role="img"
      aria-label={segs.map((s) => `${s.t.name} ${lapsWord(s.laps)}`).join(", ")}
      // empty title: the row's own "Show tyre strategy" hint stays off the strip
      title=""
    >
      <span ref={trackRef} className="stint-bar__track">
        {segs.map((s, idx) => (
          <span
            key={idx}
            className={`stint-bar__seg ${on === idx ? "is-on" : ""}`}
            style={{
              flex: `${Math.max(1, s.laps)} 1 0`,
              backgroundColor: s.t.color,
              boxShadow: s.t.light ? "inset 0 0 0 1px rgba(10,15,30,0.25)" : undefined,
            }}
          />
        ))}
        {rest > 0 && <span className="h-full" style={{ flex: `${rest} 1 0` }} />}
      </span>
      <span className="stint-bar__hits" aria-hidden="true">
        {segs.map((s, idx) => (
          <span key={idx} style={{ flex: `${Math.max(1, s.laps)} 1 0` }} onMouseEnter={() => setOn(idx)} />
        ))}
        {rest > 0 && <span style={{ flex: `${rest} 1 0` }} onMouseEnter={() => setOn(null)} />}
      </span>

      {place &&
        createPortal(
          <div
            className={`stint-card ${open ? "is-open" : ""} ${place.above ? "is-above" : ""}`}
            style={{ left: place.x, top: place.y }}
            aria-hidden="true"
          >
            <div className="stint-card__panel w-64 rounded-xl border border-border bg-card p-3 shadow-xl">
              <div className="mb-2 flex items-baseline justify-between px-2">
                <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-light">Tyre strategy</span>
                <span className="font-mono text-[10px] uppercase tracking-wider text-light">
                  {stops === 0 ? "No stop" : `${stops} ${stops === 1 ? "stop" : "stops"}`}
                </span>
              </div>
              <ul className="relative">
                <li
                  className="stint-card__glow"
                  style={{
                    height: STINT_ROW_PX,
                    transform: `translateY(${(on ?? 0) * STINT_ROW_PX}px)`,
                    opacity: on == null ? 0 : 1,
                  }}
                  aria-hidden="true"
                />
                {segs.map((s, idx) => (
                  <li
                    key={idx}
                    className="stint-card__row relative flex items-center gap-2.5 whitespace-nowrap px-2"
                    style={{ height: STINT_ROW_PX, "--i": idx }}
                  >
                    <TyreBadge t={s.t} size={22} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-sm font-bold text-dark">{s.t.name}</span>
                        <span className="font-mono text-xs font-bold tabular-nums text-medium">{lapsWord(s.laps)}</span>
                      </span>
                      <span className="mt-1 block h-1 overflow-hidden rounded-full bg-border">
                        <span
                          className="stint-card__share block h-full rounded-full"
                          style={{
                            width: `${(s.laps / scale) * 100}%`,
                            marginLeft: `${((s.from - 1) / scale) * 100}%`,
                            backgroundColor: s.t.color,
                          }}
                        />
                      </span>
                    </span>
                    <span className="w-12 text-right font-mono text-[10px] tabular-nums text-light">
                      {s.laps > 0 ? `L${s.from}–${s.to}` : NO_VALUE}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>,
          document.body
        )}
    </span>
  );
}

// The race result on a phone: one row per car instead of a table squeezed to
// three columns. Kept to what a glance down the list is for: position, team
// colour, the driver with their marks, the team and the places won or lost,
// and on the right the gap and the points. Everything else (grid slot, best
// lap, tyre strategy) folds out when the row is tapped. A tyre strip and two
// stacked times on every row made twenty rows read as noise.
function MobileClassification({ rowsKey, penaltyNote, results, scores, detailed, hasTimes, timeCell, isFin, fastestDriverId, dotdId, openStints, toggleStints }) {
  return (
    <div className="card overflow-hidden md:hidden">
      <ol key={rowsKey} className="cascade">
        {results.map((r, i) => {
          const team = r.effectiveTeam || r.team;
          const finished = isFin(r);
          const classified = r.position != null && finished;
          const winner = detailed && classified && r.position === 1;
          const isFastest = r.driverId === fastestDriverId;
          const gridDelta = r.grid != null && classified ? r.grid - r.position : null;
          const hasStints = Array.isArray(r.stints) && r.stints.length > 0;
          const time = detailed && hasTimes ? timeCell(r) : null;
          const lap = isLap(r.bestLapMs) ? fmtLap(r.bestLapMs) : null;
          const grid = detailed && r.grid != null ? r.grid : null;
          const hasDetails = hasStints || !!lap || grid != null;
          const open = hasDetails && openStints.has(r.driverId);
          const toggle = () => toggleStints(r.driverId);
          return (
            <li
              key={r.driverId}
              style={{ "--i": Math.min(i, 16) }}
              className={`${i === results.length - 1 ? "" : "border-b border-border"} ${winner ? "bg-brand/10" : ""}`}
            >
              <div
                role={hasDetails ? "button" : undefined}
                tabIndex={hasDetails ? 0 : undefined}
                aria-expanded={hasDetails ? open : undefined}
                onClick={hasDetails ? toggle : undefined}
                onKeyDown={
                  hasDetails
                    ? (e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          toggle();
                        }
                      }
                    : undefined
                }
                className={`flex items-center gap-2.5 px-3.5 py-3 ${hasDetails ? "cursor-pointer" : ""}`}
              >
                {detailed && (
                  <span className="shrink-0">
                    {!classified ? (
                      <span className="inline-flex h-8 w-8 items-center justify-center">
                        <NoData className="font-mono" />
                      </span>
                    ) : r.position <= 3 ? (
                      <Rank position={r.position} />
                    ) : (
                      <span className="inline-flex h-8 w-8 items-center justify-center font-display text-sm font-black tabular-nums text-medium">
                        {r.position}
                      </span>
                    )}
                  </span>
                )}
                <span
                  className="h-8 w-1 shrink-0 rounded-full"
                  style={{ backgroundColor: team?.color || "var(--c-border)" }}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <Flag code={countryFor(r.driverId, r.country)} />
                    <Link
                      to={`/drivers/${r.driverId}`}
                      onClick={(e) => e.stopPropagation()}
                      className="truncate font-display text-[15px] font-bold uppercase tracking-tight text-dark"
                      title={r.formerName ? `Raced as ${r.formerName}` : undefined}
                    >
                      {r.name}
                    </Link>
                    {isFastest && (
                      <span className="pill shrink-0 bg-purple-500/15 text-fl" title="Fastest lap of the race">
                        FL{r.fastestLap > 0 ? ` +${r.fastestLap}` : ""}
                      </span>
                    )}
                    {r.driverId === dotdId && (
                      <span className="pill shrink-0 bg-brand/20 text-eyebrow" title="Driver of the Day">
                        DOTD
                      </span>
                    )}
                    {r.role === "safety" && <SafetyCarBadge compact />}
                  </div>
                  {/* A shared car's second driver gets a line of their own: two
                      names side by side do not fit a phone row. */}
                  {r.coDriver && (
                    <div className="flex min-w-0 items-center gap-2">
                      <Flag code={countryFor(r.coDriver.driverId, r.coDriver.country)} />
                      <Link
                        to={`/drivers/${r.coDriver.driverId}`}
                        onClick={(e) => e.stopPropagation()}
                        className="truncate font-display text-[15px] font-bold uppercase tracking-tight text-dark"
                        aria-label={`${r.coDriver.name}, shared this car`}
                      >
                        {r.coDriver.name}
                      </Link>
                    </div>
                  )}
                  <div className="mt-0.5 flex min-w-0 items-center gap-1.5 whitespace-nowrap text-xs text-light">
                    <span className="min-w-0 truncate">
                      {team?.name}
                      {r.isSub && r.subForTeam ? " (sub)" : ""}
                    </span>
                    {gridDelta != null && gridDelta !== 0 && (
                      <span
                        className={`shrink-0 font-mono font-bold ${gridDelta > 0 ? "text-ok" : "text-bad"}`}
                        title={`Started P${r.grid}`}
                      >
                        {gridDelta > 0 ? `▲${gridDelta}` : `▼${-gridDelta}`}
                      </span>
                    )}
                    {r.penaltySeconds > 0 && (
                      <span className="shrink-0 font-mono font-bold text-warn" title="Time penalty applied">
                        +{r.penaltySeconds}s pen
                      </span>
                    )}
                  </div>
                </div>
                {time && (
                  <span className={`shrink-0 text-right font-mono text-sm tabular-nums ${winner ? "font-bold text-dark" : "text-medium"}`}>
                    {time}
                  </span>
                )}
                <div className="w-8 shrink-0 text-right">
                  {r.status && r.status !== "FINISHED" ? (
                    <StatusPill status={r.status} />
                  ) : scores ? (
                    <span className="font-mono text-lg font-bold tabular-nums text-dark">{r.points}</span>
                  ) : null}
                </div>
              </div>
              {hasDetails && (
                <div className={`grid transition-[grid-template-rows] duration-base ease-out-soft ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
                  <div className="min-h-0 overflow-hidden">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border bg-surface2/40 px-4 py-3 font-mono text-xs tabular-nums text-medium">
                      {grid != null && <span>Started P{grid}</span>}
                      {lap && <span className={isFastest ? "font-bold text-fl" : ""}>Best lap {lap}</span>}
                      {hasStints && (
                        <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
                          {r.stints.map((s, idx) => (
                            <span key={idx} className="flex items-center gap-1.5">
                              <TyreBadge t={tyreCompound(s.tyre)} size={20} />
                              {s.laps} {s.laps === 1 ? "lap" : "laps"}
                            </span>
                          ))}
                          <span className="text-light">
                            · {r.stints.length - 1} {r.stints.length - 1 === 1 ? "stop" : "stops"}
                          </span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {penaltyNote && <PenaltyNote text={penaltyNote} />}
    </div>
  );
}

// `session` ("race" | "quali") is owned by the caller — the switcher lives in
// the round header row on the Races page, not inside this component.
// ---------------------------------------------------------------------------
// A multi-class race (Le Mans with GTP and GT3 together) shows one class at a
// time, picked on a switch over the table. Each class is its own
// classification: its own P1, gaps to its own winner, its own fastest lap.
// The qualifying sheet stays the whole field. `carClass`/`onClassChange` let
// the page hold the pick, so the facts under the table can follow it; left
// off, the table keeps it itself.
// ---------------------------------------------------------------------------
// The second driver of a shared car (driver swap): "/ Name", linked to their
// page like the first. Nothing when the car had one driver.
function CoDriverName({ co, className, withFlag = false }) {
  if (!co) return null;
  return (
    <>
      <span className="shrink-0 text-light" title="Shared this car (driver swap)">
        /
      </span>
      <Link to={`/drivers/${co.driverId}`} onClick={(e) => e.stopPropagation()} className={className}>
        {co.name}
      </Link>
      {withFlag && <Flag code={countryFor(co.driverId, co.country)} />}
    </>
  );
}

export default function RaceResults({ race, results, quali = null, session = "race", carClass, onClassChange }) {
  const [ownPick, setOwnPick] = useState(null);
  const controlled = onClassChange !== undefined;
  const picked = controlled ? carClass : ownPick;
  const tabs = classTabs(race, results);
  if (!tabs.length || (session === "quali" && Array.isArray(quali) && quali.length > 0)) {
    return <Classification race={race} results={results} quali={quali} session={session} />;
  }
  const shown = shownClass(race, results, picked);
  const slice = classSlice(race, results, shown);
  return (
    <>
      <ClassSwitch tabs={tabs} value={shown} onChange={controlled ? onClassChange : setOwnPick} />
      <Classification
        race={slice.race}
        results={slice.results}
        quali={quali}
        session={session}
        rowsKey={`${race?.id}-${shown}`}
      />
    </>
  );
}

export function ClassSwitch({ tabs, value, onChange, className = "" }) {
  if (tabs.length < 2) return null;
  return (
    <div className={`mb-3 flex items-center gap-3 ${className}`}>
      <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-light">Class</span>
      <SlidingTabs
        wrapClassName="inline-flex gap-1.5"
        btnClassName="min-w-[56px] rounded-md border border-border px-3 py-1 text-xs font-bold"
        pillClassName="rounded-md bg-brand shadow"
        activeClassName="text-ink border-transparent"
        idleClassName="bg-surface2 text-light hover:text-dark"
        items={tabs.map((t) => ({ key: t, label: t }))}
        value={value}
        onChange={onChange}
      />
    </div>
  );
}

function Classification({ race, results, quali = null, session = "race", rowsKey: keyOverride }) {
  const detailed = race.hasPositions;
  // Training sessions and special events are run for fun and score nothing, but
  // they open in this same table and it printed a full 35/30/25 points column
  // plus the Tier-2 constructor column for them — numbers that look official and
  // are not in any standing. The importer still stores them, so the fix is to
  // stop showing what does not count. The API says what counts (`scores`): a
  // championship round, and the sprint of one — the sprint row is typed like a
  // special event so nothing counts it as a round of its own, yet it pays the
  // same points as the feature race under that weekend's round.
  const scores = race.scores ?? (race.type || "CHAMPIONSHIP") === "CHAMPIONSHIP";
  // A Division 2 race (the second field, on the second server) has one tier
  // for everybody: no Tier 2 re-rank column, and its own legend.
  const isDiv2 = race.division === 2;
  const showT2 = scores && !isDiv2;
  const hasQuali = Array.isArray(quali) && quali.length > 0;
  // Which drivers' tyre strategies are folded open (rows with stint data from
  // the AC import are clickable; older rounds simply have none).
  const [openStints, setOpenStints] = useState(() => new Set());
  // Switching rounds keeps the card and its column heads on screen and only
  // swaps the rows: they are keyed on the round (so they deal in afresh), and
  // the folded-open strategies of the last round close.
  const rowsKey = keyOverride ?? race?.id;
  useEffect(() => setOpenStints(new Set()), [rowsKey]);
  const toggleStints = (driverId) =>
    setOpenStints((prev) => {
      const next = new Set(prev);
      if (next.has(driverId)) next.delete(driverId);
      else next.add(driverId);
      return next;
    });

  // Whether anyone in this classification is one of the league's safety car
  // drivers — the legend only explains a mark the table actually shows.
  const hasSafetyCar = results.some((r) => r.role === "safety");
  const lapRows = results.filter((r) => isLap(r.bestLapMs));
  const hasLaps = lapRows.length > 0;
  const hasGrid = results.some((r) => r.grid != null);
  const fastestMs = hasLaps ? Math.min(...lapRows.map((r) => r.bestLapMs)) : null;
  // The admin-recorded holder (archive rounds without lap data) wins over the
  // derivation from stored lap times, so the FL pill can show without a time.
  const fastestDriverId =
    race.fastestLapDriverId ||
    (hasLaps ? lapRows.find((r) => r.bestLapMs === fastestMs)?.driverId : null);
  const dotdId = race.driverOfTheDay?.driverId || null;

  // Race time / gap column (F1-style): the winner's full race time, then each
  // finisher's gap behind it, or "+N laps" for lapped cars. Steward penalties
  // are included so the times line up with the classified order.
  const adjMs = (r) => (r.totalTimeMs > 0 ? r.totalTimeMs + (r.penaltySeconds || 0) * 1000 : null);
  const isFin = (r) => !r.status || r.status === "FINISHED";
  const leader = results.find((r) => isFin(r) && r.position === 1);
  const leaderMs = leader ? adjMs(leader) : null;
  const leaderLaps = leader?.laps ?? null;
  const hasTimes = leaderMs != null;
  function timeCell(r) {
    if (!isFin(r)) return null;
    const ms = adjMs(r);
    if (ms == null) return null;
    if (r.position === 1) return fmtDuration(ms);
    if (leaderLaps != null && r.laps != null && r.laps < leaderLaps) {
      const down = leaderLaps - r.laps;
      return `+${down} lap${down > 1 ? "s" : ""}`;
    }
    const gap = ms - (leaderMs ?? 0);
    // A smaller total time than the winner means fewer laps (no laps data to
    // say how many), so fall back to the car's own race time.
    return gap > 0 ? fmtGap(gap) : fmtDuration(ms);
  }

  // Card head wording, and the length the tyre strips are scaled to (the most
  // laps anyone drove). Shared by the phone list and the desktop table.
  const penaltyNote = hasTimes && results.some((r) => r.penaltySeconds > 0) ? "Gaps include time penalties" : null;
  const totalLaps = Math.max(
    0,
    ...results.map((r) => r.laps || (Array.isArray(r.stints) ? r.stints.reduce((s, x) => s + (x.laps || 0), 0) : 0))
  );
  const hasAnyStints = results.some((r) => Array.isArray(r.stints) && r.stints.length > 0);

  if (hasQuali && session === "quali") return <QualiTable rows={quali} rowsKey={rowsKey} />;

  return (
    <>
    <MobileClassification
      rowsKey={rowsKey}
      penaltyNote={penaltyNote}
      results={results}
      scores={scores}
      detailed={detailed}
      hasTimes={hasTimes}
      timeCell={timeCell}
      isFin={isFin}
      fastestDriverId={fastestDriverId}
      dotdId={dotdId}
      openStints={openStints}
      toggleStints={toggleStints}
    />
    {/* From md up the full table; phones get the row list above. */}
    <div className="card hidden overflow-hidden md:block">
      {/* overflow-y-hidden: a box that scrolls sideways cannot leave the
          other axis visible (it computes to auto), and the rows rising in from
          just below their slots flashed a vertical scrollbar while they did. */}
      <div className="overflow-x-auto overflow-y-hidden">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-border bg-surface2/50 text-left font-mono text-[11px] font-bold uppercase tracking-wider text-light">
              {detailed && <th className="w-14 px-3 py-3 text-center">Pos</th>}
              {detailed && hasGrid && <th className="hidden px-3 py-3 text-center md:table-cell">Grid</th>}
              <th className="px-3 py-3">Driver</th>
              <th className="hidden px-3 py-3 sm:table-cell">Team</th>
              {/* phones: the race time moves under the driver name; the Time
                  column only appears from md up. DNF/DSQ shows in the points
                  column (those drivers score 0 anyway). */}
              {detailed && hasTimes && <th className="hidden px-3 py-3 text-right md:table-cell">Time</th>}
              {detailed && hasLaps && <th className="hidden px-3 py-3 text-right md:table-cell">Best Lap</th>}
              {hasAnyStints && <th className="hidden px-3 py-3 lg:table-cell">Tyres</th>}
              {detailed && showT2 && (
                <th className="hidden px-3 py-3 text-center lg:table-cell">
                  <span className="inline-flex items-center">
                    Tier 2
                    <Help text="Tier-2 constructor scoring: Tier-1 drivers are removed, the rest of the field is re-ranked, and points are awarded by that new position. Shows the driver's Tier-2 position and the points it gave their constructor. Tier-1 drivers don't score here." />
                  </span>
                </th>
              )}
              {/* The column stays even when nothing scores: it is also where a
                  DNF or DSQ is shown, and a retirement is just as real in a
                  training session. Only the points number goes. */}
              <th className="px-4 py-3 text-right">{scores ? "Pts" : ""}</th>
            </tr>
          </thead>
          {/* cascade: rows rise in one after another, like the standings tables */}
          <tbody key={rowsKey} className="cascade">
            {results.map((r, i) => {
              const tier = r.tier ?? r.team?.tier;
              const isFastest = r.driverId === fastestDriverId;
              const gridDelta = r.grid != null && r.position != null && isFin(r) ? r.grid - r.position : null;
              const hasStints = Array.isArray(r.stints) && r.stints.length > 0;
              const stintsOpen = hasStints && openStints.has(r.driverId);
              // Total column count for the expander row's colSpan.
              const colCount =
                2 + // driver + the points/status column
                1 + // team (sm+)
                (detailed ? 1 : 0) +
                (detailed && hasGrid ? 1 : 0) +
                (detailed && hasTimes ? 1 : 0) +
                (detailed && hasLaps ? 1 : 0) +
                (detailed && showT2 ? 1 : 0) + // the Tier-2 column
                (hasAnyStints ? 1 : 0); // the tyre strip (lg+)
              return (
                <Fragment key={r.driverId}>
                <tr
                  style={{ "--i": Math.min(i, 16) }}
                  onClick={hasStints ? () => toggleStints(r.driverId) : undefined}
                  title={hasStints ? "Show tyre strategy" : undefined}
                  // the drawer row after it means last: never matches any more
                  className={`transition hover:bg-surface2 ${i % 2 ? "" : "bg-surface2/30"} ${
                    i === results.length - 1 ? "" : "border-b border-border"
                  } ${hasStints ? "cursor-pointer" : ""}`}
                >
                  {detailed && (
                    <td className="px-3 py-3.5 text-center">
                      {/* DNF/DSQ hold no classified place (the table has no gaps),
                          so their old raw number (19, 21 after P32) stays out. */}
                      {r.position != null && isFin(r) ? (
                        <Rank position={r.position} />
                      ) : (
                        <NoData className="font-mono" />
                      )}
                    </td>
                  )}

                  {detailed && hasGrid && (
                    <td className="hidden px-3 py-3.5 text-center md:table-cell">
                      {r.grid != null ? (
                        <span className="inline-flex items-center gap-1.5">
                          <span className="font-mono text-sm tabular-nums text-medium">{r.grid}</span>
                          {gridDelta != null && gridDelta !== 0 && (
                            <span
                              className={`font-mono text-[10px] font-bold ${
                                gridDelta > 0 ? "text-ok" : "text-bad"
                              }`}
                            >
                              {gridDelta > 0 ? `▲${gridDelta}` : `▼${-gridDelta}`}
                            </span>
                          )}
                        </span>
                      ) : (
                        <NoData className="font-mono" />
                      )}
                    </td>
                  )}

                  <td className="px-3 py-3.5">
                    {/* The chevron sits outside the wrapping row, or on a phone it
                        wrapped onto a line of its own under the name. */}
                    <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      {/* bar + name + flag wrap as one unit, so a long name never
                          leaves the colour bar stranded on its own line */}
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span
                          className="h-7 w-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: r.team.color }}
                        />
                        <Link
                          to={`/drivers/${r.driverId}`}
                          onClick={(e) => e.stopPropagation()}
                          className="font-display text-base font-bold uppercase tracking-tight text-dark transition hover:text-brand"
                          title={r.formerName ? `Raced as ${r.formerName}` : undefined}
                        >
                          {r.name}
                        </Link>
                        <Flag code={countryFor(r.driverId, r.country)} />
                        <CoDriverName
                          co={r.coDriver}
                          withFlag
                          className="font-display text-base font-bold uppercase tracking-tight text-dark transition hover:text-brand"
                        />
                      </span>
                      {tier != null && <TierBadge tier={tier} />}
                      {r.role === "safety" && <SafetyCarBadge compact />}
                      {r.driverId === dotdId && (
                        <span className="pill bg-brand/20 text-brand" title="Driver of the Day">
                          DOTD
                        </span>
                      )}
                      {isFastest && (
                        <span
                          className="pill bg-purple-500/15 text-fl"
                          title={
                            r.fastestLap > 0
                              ? `Fastest lap of the race: +${r.fastestLap} bonus point${r.fastestLap === 1 ? "" : "s"}`
                              : race.fastestLapPoints > 0
                                ? "Fastest lap of the race (no bonus: did not finish, or an official result)"
                                : "Fastest lap of the race"
                          }
                        >
                          FL{r.fastestLap > 0 ? ` +${r.fastestLap}` : ""}
                        </span>
                      )}
                      {r.isSub && r.subForTeam && (
                        <span className="pill bg-warn/15 text-warn">sub · {r.subForTeam.name}</span>
                      )}
                      {r.penaltySeconds > 0 && (
                        <span className="pill bg-warn/15 normal-case text-warn" title="Time penalty applied">
                          +{r.penaltySeconds}s
                        </span>
                      )}
                    </div>
                    {/* phones: race time as a sub-line, since the Time column
                        doesn't fit next to the points there */}
                    {detailed && hasTimes && timeCell(r) && (
                      <div className="mt-1 pl-4 font-mono text-xs tabular-nums text-light md:hidden">
                        {timeCell(r)}
                      </div>
                    )}
                    </div>
                    {hasStints && (
                      <ChevronRight
                        className={`h-3.5 w-3.5 shrink-0 text-light transition-transform ${stintsOpen ? "rotate-90" : ""}`}
                        strokeWidth={2.5}
                        aria-hidden="true"
                      />
                    )}
                    </div>
                  </td>

                  <td className="hidden px-3 py-3.5 sm:table-cell">
                    {(() => {
                      const t = r.effectiveTeam || r.team;
                      return (
                        <Link to={`/teams/${t.id}`} onClick={(e) => e.stopPropagation()} className="inline-flex transition hover:opacity-80">
                          <TeamLogo
                            id={t.id}
                            name={t.name}
                            color={t.color}
                            logoUrl={t.logoUrl}
                            size={20}
                            showName
                            nameClassName="truncate text-sm text-medium"
                          />
                        </Link>
                      );
                    })()}
                  </td>

                  {detailed && hasTimes && (
                    <td
                      className={`hidden px-3 py-3.5 text-right font-mono text-sm tabular-nums md:table-cell ${
                        r.position === 1 ? "font-bold text-dark" : "text-medium"
                      }`}
                    >
                      {timeCell(r) || <NoData />}
                    </td>
                  )}

                  {detailed && hasLaps && (
                    <td
                      className={`hidden px-3 py-3.5 text-right font-mono text-sm tabular-nums md:table-cell ${
                        isFastest ? "font-bold text-fl" : "text-medium"
                      }`}
                    >
                      {fmtLap(r.bestLapMs) || <NoData label="no lap set" />}
                    </td>
                  )}

                  {hasAnyStints && (
                    <td className="hidden w-36 px-3 py-3.5 lg:table-cell">
                      {hasStints ? <StintBar stints={r.stints} totalLaps={totalLaps} /> : <NoData className="font-mono" />}
                    </td>
                  )}

                  {detailed && showT2 && (
                    <td className="hidden px-3 py-3.5 text-center lg:table-cell">
                      {r.t2 ? (
                        <span className="inline-flex items-center gap-2">
                          <span className="pill bg-link/10 text-link">P{r.t2.rank}</span>
                          {r.t2.scoresForTeam ? (
                            <span className="font-mono text-sm font-bold tabular-nums text-dark">
                              +{r.t2.points}
                            </span>
                          ) : (
                            <span
                              className="font-mono text-[11px] uppercase text-light"
                              title="Occupies a slot in the Tier-2 ranking but scores for no constructor (reserve without a Tier-2 team)."
                            >
                              slot only
                            </span>
                          )}
                        </span>
                      ) : (
                        <NoData className="font-mono" />
                      )}
                    </td>
                  )}

                  <td className="px-4 py-3.5 text-right">
                    {r.status && r.status !== "FINISHED" ? (
                      <StatusPill status={r.status} />
                    ) : scores ? (
                      <span className="font-mono text-lg font-bold tabular-nums text-dark">{r.points}</span>
                    ) : null}
                  </td>
                </tr>
                {/* Always there, folded to zero height when closed, so opening it
                    slides down instead of popping in. w-0 min-w-full keeps the
                    strip out of the table's width sums: sized normally, a long
                    strategy widened its column and shoved the driver column
                    narrower, which wrapped badges in rows further up. */}
                {hasStints && (
                  <tr aria-hidden={!stintsOpen}>
                    <td colSpan={colCount} className="p-0">
                      <div className={`stint-drawer grid w-0 min-w-full transition-[grid-template-rows] duration-base ease-out-soft ${stintsOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
                      <div className="min-h-0 overflow-hidden">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-surface2/40 px-4 py-3 sm:pl-8">
                        <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-light">
                          Tyre strategy
                        </span>
                        {r.stints.map((s, idx) => {
                          const t = tyreCompound(s.tyre);
                          return (
                            <span key={idx} className="flex items-center gap-1.5">
                              {idx > 0 && (
                                <svg viewBox="0 0 24 24" className="h-3 w-3 text-faint" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d="M5 12h14M13 6l6 6-6 6" />
                                </svg>
                              )}
                              <TyreBadge t={t} size={22} />
                              <span className="font-mono text-xs tabular-nums text-medium">
                                {s.laps} {s.laps === 1 ? "lap" : "laps"}
                              </span>
                            </span>
                          );
                        })}
                        <span className="font-mono text-[10px] uppercase tracking-wider text-light">
                          · {r.stints.length - 1} {r.stints.length - 1 === 1 ? "stop" : "stops"}
                        </span>
                      </div>
                      </div>
                      </div>
                    </td>
                  </tr>
                )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {detailed && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-border bg-surface2/60 px-4 py-3 text-[11px] text-light">
          <span className="font-bold uppercase tracking-wider text-medium">Legend</span>
          {isDiv2 ? (
            <span className="flex items-center gap-1.5">
              <TierBadge tier={3} /> Division&nbsp;2
            </span>
          ) : (
            <>
              <span className="flex items-center gap-1.5">
                <TierBadge tier={1} /> Tier&nbsp;1
              </span>
              <span className="flex items-center gap-1.5">
                <TierBadge tier={2} /> Tier&nbsp;2
              </span>
            </>
          )}
          <span className="flex items-center gap-1.5">
            <TierBadge tier={0} /> Reserve
          </span>
          {Array.isArray(race.pointsTable) && race.pointsTable.length > 0 && (
            <span className="flex items-center gap-1.5" title={`Points per position for this round: ${race.pointsTable.join(", ")}`}>
              <span className="pill bg-warn/15 text-warn">*</span> Own points table for this round
            </span>
          )}
          {fastestDriverId && (
            <span className="flex items-center gap-1.5">
              <span className="pill bg-purple-500/15 text-fl">FL</span> Fastest lap
            </span>
          )}
          {hasSafetyCar && (
            <span className="flex items-center gap-1.5">
              <SafetyCarBadge compact /> Safety car driver
            </span>
          )}
          {!isDiv2 && (
            <span>
              <span className="font-semibold text-medium">Tier 2 column</span> = re-ranked position once Tier-1
              drivers are removed → constructor points.
            </span>
          )}
        </div>
      )}
      {penaltyNote && <PenaltyNote text={penaltyNote} />}
    </div>
    </>
  );
}
