import { useMemo, useRef, useState, useEffect, useCallback } from "react";
import { Minus, Plus, Star, X } from "lucide-react";
import { api } from "../api/client.js";
import { createProgressTracker, computePitWindow, positionAtSpline, TRAFFIC_MS } from "../utils/pitWindow.mjs";
import { useOwnLiveGuids, usePitWindowShown } from "../hooks/usePitWindow.js";
import PitWindowPanel from "./PitWindowPanel.jsx";
import { circuitForLive } from "../data/circuits.js";
import { aerialForTrack } from "../data/aerialMaps.js";
import { PLAYOUT_AWAY_MS, notePlayout, stepPlayout } from "../utils/livePlayout.mjs";
import SlidingTabs from "./SlidingTabs.jsx";
import SuggestHighlight from "./SuggestHighlight.jsx";
import LiveTrack3D from "./LiveTrack3D.jsx";
import { useTrackLine } from "../hooks/useTrackLine.js";

// Live track map. Two modes:
//
//  1. REAL map (preferred): when the session ships map calibration, we draw the
//     server manager's own overhead map.png (proxied at /api/live/map.png) and
//     place each car by its REAL world position (ET53 Pos), projected with the
//     map.ini calibration. These positions are exact, so no "approximate" caveat.
//  2. STYLISED fallback: no calibration -> the shared circuit outline with cars
//     walked along the SVG path by NormalisedSplinePos (indicative, not surveyed).
//
// SECTORS: once the circuit's sector lines are known (session.sectorLines,
// learned from laps on the backend) the start line and the two sector lines are
// marked. On the real map they are placed along the track's AI line itself
// (/api/live/track-line) — the line the map.png band is drawn around — which
// starts where the lap starts; on the outline, along the outline itself, the
// same path the cars are walked along. No lines known, no markers: the map
// never guesses thirds. The lap is not coloured by sector: that colour line sat
// off the band on some circuits (china_gp, the Nordschleife) and was dropped.
//
// CARS are round markers in the team colour with the race number on them, and
// a short name tag beside the followed car and the first few of the running
// order. Tags take whichever corner of their car is free, and a leader whose
// tag would land on another tag or car goes without, so a bunched field reads
// as numbers instead of a pile of labels.
//
// MOTION: the board only updates every ~700ms (and per-car telemetry can be
// sparser), so a CSS transition made the cars surge-and-stall. Instead a
// requestAnimationFrame loop interpolates every car's position between its last
// two updates and drives the follow-camera from the same interpolated point.
// Lite graphics / reduced motion snap to the newest data instead.
//
// The positions themselves come from the socket's position fast-lane
// (onPositions, ~5 a second) wherever it is running, played back on the
// server's clock from a small buffer (see PLAYOUT), and from the board only
// for a car the fast-lane has not mentioned lately: the board decides WHICH
// cars are on the map, the fast-lane WHERE they are.
//
// FOCUS MODE (both variants): clicking a car zooms onto it and follows; the
// +/- controls change how close (to read two cars side by side, zoom in).
// Clicking anywhere else zooms back out. The followed car's cockpit numbers
// (speed, gear, revs) sit in a panel bottom left, under the map on a phone.
//
// HIGHLIGHTS: a corner can carry a moment from the league's past (two cars
// touching there, a title decided), added by an admin in the Tracks tab
// (backend lib/trackProfile.js). The Highlights button, off by default, marks
// those corners, and only those, with a starred disc just outside the bend;
// pointing at one (or tapping it) opens a card with the title, the story and
// the picture. Real map only: the outline's start line and direction are not
// the circuit's, and a moment pinned to the wrong corner is worse than none.
// Beside the button, "Suggest a highlight" lets anyone tell the admins about a
// moment that is missing (SuggestHighlight.jsx); it is there for every circuit
// that has corners to pin one to, also while none has a highlight yet.
//
// AC map.pngs draw the circuit on transparency: dark asphalt with white edges.
// That reads on a dark card as-is; the light theme inverts the image so the
// asphalt comes out pale and the edges black (see .live-map in index.css).

const ZOOM_DEFAULT = 3;
const ZOOM_MIN = 1.6;
const ZOOM_MAX = 7;

// Where a car is RIGHT NOW between its last two updates. Gliding starts when
// an update lands (from wherever the car was rendered at that moment) and
// takes as long as the gap between the two updates — so an irregular feed
// still reads as one continuous speed.
function interpNow(st, now) {
  const f = Math.min(1, Math.max(0, (now - st.next.t) / (st.dur || 700)));
  return {
    x: st.prev.x + (st.next.x - st.prev.x) * f,
    y: st.prev.y + (st.next.y - st.prev.y) * f,
  };
}

// The rAF driver shared by both map variants: feeds car updates into per-car
// interpolation states and writes transforms straight to the DOM every frame
// (no React re-render per frame). Also steers the follow-camera, and keeps the
// markers marker-sized while the camera is zoomed in: the marker group is
// scaled down by the square root of the zoom, written only when that changes.
// A car the fast-lane moved this recently is not moved by the board as well:
// the board's position is the same reading, up to 700ms older. Longer than the
// pauses a stalling connection to the race server makes (and than the playback
// delay that covers them), or a board landing just before the fast-lane frame
// that ends such a pause threw the car's buffer away and the car jumped.
const FAST_LANE_HOLD_MS = 8000;

// Glide one car's state towards a new board point. The glide starts from
// wherever the car is drawn right now and lasts as long as the gap since its
// previous update, so it arrives about when the next one is due.
function glideTo(st, x, y, now) {
  // Only a real movement counts as an update. The upstream's per-car
  // telemetry is often sparser than the board tick, so the same position
  // arrives on several boards in a row — and re-stamping those made the car
  // sprint for one tick, then stand still until its next real fix (the
  // surge-and-stall rhythm race night made visible). Skipped, the glide spans
  // the car's ACTUAL update gap instead: constant speed, however irregular the
  // feed.
  if (x === st.next.x && y === st.next.y) return;
  const cur = interpNow(st, now);
  // (next.t - prev.t is useless here: both are stamped at the update.)
  st.dur = Math.min(2000, Math.max(120, now - st.lastAt));
  st.lastAt = now;
  st.prev = { ...cur, t: now };
  st.next = { x, y, t: now };
}

// PLAYBACK for the fast-lane: see utils/livePlayout.mjs, shared with the 3D view.

// Where a fast-lane car is at server time `ts`, from its buffered readings.
function sampleAt(buf, ts) {
  if (ts <= buf[0].ts) return buf[0];
  for (let i = 1; i < buf.length; i++) {
    const b = buf[i];
    if (ts < b.ts) {
      const a = buf[i - 1];
      const f = (ts - a.ts) / (b.ts - a.ts);
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
    }
  }
  return buf[buf.length - 1]; // nothing newer yet: wait where the last one was
}

function useSmoothCars({ dots, focusGuid, zoom, camInfo, onPositions, project }) {
  const els = useRef(new Map()); // guid -> { el, car, k }
  const states = useRef(new Map()); // guid -> { prev, next, buf? }
  const playout = useRef({ frames: [], target: null, lag: null });
  const camRef = useRef(null);
  const liveRef = useRef({ focusGuid, zoom, camInfo, zoomShown: 1, cameraX: null, cameraY: null });
  liveRef.current.focusGuid = focusGuid;
  liveRef.current.zoom = zoom;
  liveRef.current.camInfo = camInfo;

  const register = useCallback((guid) => (el) => {
    if (el) els.current.set(guid, { el, car: el.querySelector("[data-car]"), k: null });
    else els.current.delete(guid);
  }, []);

  // New board data: current rendered point becomes the glide's start.
  useEffect(() => {
    const now = performance.now();
    const seen = new Set();
    for (const d of dots) {
      seen.add(d.guid);
      const st = states.current.get(d.guid);
      if (!st) {
        states.current.set(d.guid, {
          prev: { x: d.x, y: d.y, t: now },
          next: { x: d.x, y: d.y, t: now },
          lastAt: now,
          dur: 700,
        });
      } else if (!(st.fastAt && now - st.fastAt < FAST_LANE_HOLD_MS)) {
        // The fast-lane has gone quiet (a held result, a dropped
        // subscription): the board takes the car over from where it is drawn.
        if (st.buf) {
          st.prev = st.next = { ...(st.shown || st.next), t: now };
          st.buf = null;
          st.fastAt = null;
        }
        glideTo(st, d.x, d.y, now);
      }
    }
    for (const g of [...states.current.keys()]) if (!seen.has(g)) states.current.delete(g);
  }, [dots]);

  // The position fast-lane: buffers the readings of the cars the board has put
  // on the map, for the playback below — no React render per frame.
  const projectRef = useRef(project);
  projectRef.current = project;
  useEffect(() => {
    if (!onPositions) return undefined;
    return onPositions((rows, t, arrival) => {
      const proj = projectRef.current;
      if (!proj || !Array.isArray(rows) || typeof t !== "number") return;
      let need = null;
      for (const [guid, x, z, spline, age] of rows) {
        const st = states.current.get(guid);
        if (!st) continue;
        const pt = proj(x, z, spline);
        if (!pt) continue;
        const ts = t - (Number(age) || 0);
        st.buf ??= [];
        // Out of order or repeated (a server switch, a reconnect): dropped.
        const prev = st.buf.length ? st.buf[st.buf.length - 1].ts : null;
        if (prev != null && ts <= prev) continue;
        if (prev != null && ts - prev < PLAYOUT_AWAY_MS) need = Math.max(need ?? -Infinity, arrival - prev);
        // Back after being away: start over from here, rather than glide
        // across the infield from wherever the car was last seen.
        else if (prev != null) st.buf.length = 0;
        st.buf.push({ ts, x: pt[0], y: pt[1] });
        if (st.buf.length > 40) st.buf.shift(); // ~8s, far more than the delay
        st.fastAt = arrival;
      }
      notePlayout(playout.current, t, arrival, need);
    });
  }, [onPositions]);

  useEffect(() => {
    let raf;
    let lastFrame = performance.now();
    const tick = () => {
      const now = performance.now();
      const dt = Math.min(now - lastFrame, 64);
      lastFrame = now;
      const { focusGuid: fg, zoom: zTarget, camInfo: ci } = liveRef.current;
      const instant =
        document.documentElement.classList.contains("fx-lite") ||
        (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      const k = 1 / Math.sqrt(liveRef.current.zoomShown);
      const pc = playout.current;
      stepPlayout(pc, dt);
      const playAt = pc.lag == null ? null : now - pc.lag; // server time on show
      let focusPos = null;
      for (const [guid, st] of states.current) {
        const reg = els.current.get(guid);
        let p;
        if (st.buf?.length && playAt != null) {
          // Readings already played are dropped, all but the one the car is
          // gliding away from.
          while (st.buf.length > 2 && st.buf[1].ts <= playAt) st.buf.shift();
          p = instant ? st.buf[st.buf.length - 1] : sampleAt(st.buf, playAt);
        } else {
          p = instant ? { x: st.next.x, y: st.next.y } : interpNow(st, now);
        }
        st.shown = p;
        if (reg) {
          reg.el.style.transform = `translate(${p.x}px, ${p.y}px)`;
          if (reg.car && reg.k !== k) {
            reg.k = k;
            reg.car.setAttribute("transform", `${reg.car.dataset.rot ? `rotate(${reg.car.dataset.rot}) ` : ""}scale(${k})`);
          }
        }
        if (guid === fg) focusPos = p;
      }
      const cam = camRef.current;
      if (cam && ci) {
        // Ease BOTH camera position and zoom from the currently displayed view.
        // Switching drivers or returning to overview can interrupt the flight.
        const target = focusPos ? zTarget : 1;
        // A zoom of 1 is the whole circuit, wherever the followed car is (the
        // pit window keeps the map there): no panning after it.
        if (target <= 1) focusPos = null;
        const blend = instant ? 1 : 1 - Math.exp(-dt / 190);
        const z = liveRef.current.zoomShown + (target - liveRef.current.zoomShown) * blend;
        // Settle exactly on the target, so the marker scale above stops being
        // rewritten once the camera has arrived.
        liveRef.current.zoomShown = Math.abs(target - z) < 0.002 ? target : z;
        const cx = ci.w / 2, cy = ci.h / 2;
        const state = liveRef.current;
        state.cameraX ??= cx;
        state.cameraY ??= cy;
        state.cameraX += ((focusPos?.x ?? cx) - state.cameraX) * blend;
        state.cameraY += ((focusPos?.y ?? cy) - state.cameraY) * blend;
        cam.style.transform = `translate(${cx - z * state.cameraX}px, ${cy - z * state.cameraY}px) scale(${z})`;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return { register, camRef };
}

// How big one viewBox unit is on screen, from the svg's rendered box ("meet"
// scaling: the smaller of the two ratios). Measured once per resize, never
// per frame. Null until the first measurement.
function useFitScale(el, vbW, vbH) {
  const [box, setBox] = useState(null);
  useEffect(() => {
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setBox((b) => (b && Math.abs(b.w - width) < 1 && Math.abs(b.h - height) < 1 ? b : { w: width, h: height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  if (!box || !box.w || !box.h || !vbW || !vbH) return null;
  const s = Math.min(box.w / vbW, box.h / vbH);
  return { s, drawnW: vbW * s };
}

// Marker radius in viewBox units. Sized for the SCREEN rather than for the
// circuit: a share of the map's own size made the numbers unreadable on a
// phone and needlessly big on a wide one. Between 8.5 and 14 px, growing with
// the map; the circuit-relative size stands in until the map is measured.
function markerRadius(fit, fallback) {
  if (!fit) return fallback;
  const px = Math.min(14, Math.max(8.5, fit.drawnW * 0.017));
  return px / fit.s;
}

// Dark or white type on a team colour, whichever reads.
function inkOn(color) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(color || ""));
  if (!m) return "#ffffff";
  const hex = m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1];
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6 ? "#0f172a" : "#ffffff";
}

// Three letters for the name tag, F1 style: the first three of the name.
function tagCode(name) {
  const letters = String(name || "").replace(/[^\p{L}\p{N}]/gu, "");
  return (letters.slice(0, 3) || "?").toUpperCase();
}

// AC's raw gear: 0 = reverse, 1 = neutral, 2 = first.
function gearLabel(g) {
  return g === 0 ? "R" : g === 1 ? "N" : g - 1;
}

// One car as the map draws it, whichever of the two maps it is on.
function toDot(car, x, y, matchFn) {
  const m = matchFn ? matchFn(car) : null;
  const color = m?.teamColor || "#94a3b8";
  const title = m?.nabsName || car.name;
  // The disc carries the running position: on a map the question is who is
  // where in the race, and a race number answers it only for whoever knows
  // the numbers by heart. Without a position yet, the number, then initials.
  const label = car.isSafetyCar
    ? "SC"
    : car.racePosition != null
      ? String(car.racePosition)
      : car.raceNumber != null
        ? String(car.raceNumber)
        : (car.initials || car.name || "").slice(0, 3);
  return {
    guid: car.guid,
    x,
    y,
    color,
    ink: inkOn(color),
    label,
    title,
    code: tagCode(title),
    inPits: !!car.inPits,
    isSafetyCar: !!car.isSafetyCar,
  };
}

// ---- Name tags ---------------------------------------------------------------

// Tag size and the four corners it may sit in, in multiples of the marker
// radius, relative to the car (screen orientation: up is up).
const TAG_W = 3.5;
const TAG_H = 1.7;
const TAG_GAP = 0.85;
function tagSpots(r) {
  const w = r * TAG_W, h = r * TAG_H, g = r * TAG_GAP;
  return [
    { x: g, y: -g - h, w, h }, // up right
    { x: -g - w, y: -g - h, w, h }, // up left
    { x: g, y: g, w, h }, // down right
    { x: -g - w, y: g, w, h }, // down left
  ];
}

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// Which cars get a tag, and in which corner. The followed car always has one;
// then the first `cap` cars of the running order (the board's own order), each
// in the first corner that is clear of the tags already placed and of every
// other car's marker, keeping last time's corner while it stays clear so tags
// do not hop around. A car with no clear corner simply goes without. Worked
// out once per board update, not per frame.
function placeTags({ dots, focusGuid, r, k, rotated, H, cap, last }) {
  // Tags are drawn upright, so the sums are done the way the map is SHOWN:
  // a portrait circuit is turned a quarter (see RealTrackMap).
  const screen = (d) => (rotated ? { x: H - d.y, y: d.x } : { x: d.x, y: d.y });
  const pts = dots.map((d) => ({ guid: d.guid, ...screen(d) }));
  const at = new Map(pts.map((p) => [p.guid, p]));
  const spots = tagSpots(r);
  const rr = r * k;
  const hitsCar = (rect, own) =>
    pts.some((p) => p.guid !== own && overlaps(rect, { x: p.x - rr, y: p.y - rr, w: rr * 2, h: rr * 2 }));
  const rectAt = (p, i) => ({ x: p.x + spots[i].x * k, y: p.y + spots[i].y * k, w: spots[i].w * k, h: spots[i].h * k });

  const want = [];
  const focus = dots.find((d) => d.guid === focusGuid);
  if (focus) want.push(focus);
  for (const d of dots) {
    if (want.length >= cap + (focus ? 1 : 0)) break;
    if (d.guid === focusGuid || d.inPits || d.isSafetyCar) continue;
    want.push(d);
  }

  const placed = [];
  const out = new Map();
  for (const d of want) {
    const p = at.get(d.guid);
    const prev = last.get(d.guid);
    const order = prev != null ? [prev, 0, 1, 2, 3] : [0, 1, 2, 3];
    let chosen = order.find((i) => {
      const rect = rectAt(p, i);
      return !placed.some((q) => overlaps(q, rect)) && !hitsCar(rect, d.guid);
    });
    // The followed car is first in line, so nothing has been placed yet: only
    // other cars can be in the way, and it gets its tag regardless.
    if (chosen == null && d.guid === focusGuid) chosen = prev ?? 0;
    if (chosen == null) continue;
    placed.push(rectAt(p, chosen));
    out.set(d.guid, chosen);
  }
  last.clear();
  for (const [g, i] of out) last.set(g, i);
  return out;
}

// One car marker: a disc in the team colour with the race number on it, the
// name tag when it has one, and a halo while it is the followed car. The disc,
// tag and halo sit in one group the rAF driver scales (see useSmoothCars), and
// that group turns back upright on a portrait map. Clickable to (un)follow.
function CarMarker({ d, r, spot, isFocusTarget, counterRotate, onFocus, registerRef, aerial = false }) {
  const tag = spot != null ? tagSpots(r)[spot] : null;
  const stripe = r * 0.34;
  const fs = d.label.length >= 3 ? r * 0.78 : r * 0.98;
  return (
    <g
      ref={registerRef}
      style={{ transform: `translate(${d.x}px, ${d.y}px)`, opacity: d.inPits ? (aerial ? 0.8 : 0.45) : 1, cursor: "pointer" }}
      onClick={(ev) => {
        ev.stopPropagation();
        onFocus(isFocusTarget ? null : d.guid);
      }}
    >
      <title>{d.title}</title>
      <g data-car data-rot={counterRotate ? "-90" : undefined} transform={counterRotate ? "rotate(-90) scale(1)" : "scale(1)"}>
        {isFocusTarget && (
          <>
            <circle r={r * 2.2} className="fill-brand/35" />
            <circle r={r * 1.55} fill="none" className="stroke-brand" strokeWidth={r * 0.28} />
          </>
        )}
        {/* generous invisible hit area, a small disc is fiddly to tap */}
        <circle r={r * 1.6} fill="transparent" stroke="none" />
        <circle r={r} fill={d.color} stroke="#ffffff" strokeWidth={r * 0.2} />
        <text
          y={r * 0.04}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={fs}
          fontWeight="800"
          fill={d.ink}
          className="font-mono"
          style={{ pointerEvents: "none" }}
        >
          {d.label}
        </text>
        {tag && (
          <g transform={`translate(${tag.x} ${tag.y})`} style={{ pointerEvents: "none" }}>
            {/* The followed car's tag in the series colour; the rest in the
                text colour, so dark on the light map and light on the dark. */}
            <rect width={tag.w} height={tag.h} rx={r * 0.36} className={isFocusTarget ? "fill-brand" : "fill-dark"} />
            <rect width={stripe} height={tag.h} fill={d.color} />
            <text
              x={(tag.w + stripe) / 2}
              y={tag.h / 2 + r * 0.04}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={r * 1.05}
              fontWeight="800"
              className={`font-mono ${isFocusTarget ? "fill-onbrand" : "fill-card"}`}
            >
              {d.code}
            </text>
          </g>
        )}
      </g>
    </g>
  );
}

// The tags for a set of dots, recomputed per board update.
function useTags({ dots, focusGuid, zoom, r, rotated, H }) {
  const last = useRef(new Map());
  // Name tags for the top three only (plus the car being followed, which
  // placeTags always adds): more than that and a bunched field turns into a
  // pile of labels.
  const cap = 3;
  return useMemo(
    () => placeTags({ dots, focusGuid, r, k: focusGuid ? 1 / Math.sqrt(zoom) : 1, rotated, H, cap, last: last.current }),
    [dots, focusGuid, zoom, r, rotated, H, cap]
  );
}

// ---- Sectors -----------------------------------------------------------------

// The lap as a polyline (first point = start line), with a way to find any
// point on it by share of the lap, and where its two sector lines fall.
function sectorGeometry(points, lines) {
  if (!lines) return null;
  const line = lineGeometry(points);
  if (!line) return null;
  const [s1, s2] = lines.map((v) => v / 100);
  return { at: line.at, cuts: [s1, s2] };
}

// Any point on the lap's polyline by share of the lap (0 = the start line).
function lineGeometry(points) {
  if (!points || points.length < 3) return null;
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  const total = cum[cum.length - 1];
  if (!total) return null;
  const at = (f) => {
    const want = Math.min(1, Math.max(0, f)) * total;
    let i = 1;
    while (i < cum.length - 1 && cum[i] < want) i++;
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const span = cum[i] - cum[i - 1] || 1;
    const t = (want - cum[i - 1]) / span;
    return { x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t, angle: (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI };
  };
  return { at };
}

// ---- Pit window --------------------------------------------------------------

// Where the pit window's car would rejoin: a dashed ring with a PIT tag, amber
// when it lands right next to another car. Glides like a car (it is fed to
// useSmoothCars under its own id) and stays out of the way of clicks.
const GHOST_ID = "__pit";
function PitGhost({ x, y, r, traffic, counterRotate, registerRef }) {
  const ring = r * 2.3;
  const tagW = r * 2.9;
  const tagH = r * 1.45;
  const tone = traffic ? "stroke-amber-500" : "stroke-dark";
  return (
    <g ref={registerRef} style={{ transform: `translate(${x}px, ${y}px)`, pointerEvents: "none" }}>
      <g data-car data-rot={counterRotate ? "-90" : undefined} transform={counterRotate ? "rotate(-90) scale(1)" : "scale(1)"}>
        <circle r={ring} className={traffic ? "fill-amber-500" : "fill-dark"} opacity={0.12} />
        <circle
          r={ring}
          fill="none"
          className={tone}
          strokeWidth={r * 0.28}
          strokeDasharray={`${r * 0.75} ${r * 0.55}`}
          strokeLinecap="round"
        />
        <g transform={`translate(${-tagW / 2} ${-ring - tagH - r * 0.35})`}>
          <rect width={tagW} height={tagH} rx={r * 0.36} className={traffic ? "fill-amber-500" : "fill-dark"} />
          <text
            x={tagW / 2}
            y={tagH / 2 + r * 0.04}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={r * 0.95}
            fontWeight="800"
            className={`font-mono ${traffic ? "fill-[#1f1300]" : "fill-card"}`}
          >
            PIT
          </text>
        </g>
      </g>
    </g>
  );
}

// The ghost's place on the drawn map, or null. `toXY` projects a world
// position; `atSpline` finds a share of the lap on the drawn circuit.
function ghostDotFor(ghost, toXY, atSpline) {
  if (!ghost) return null;
  const p = ghost.pos && toXY ? toXY(ghost.pos) : atSpline ? atSpline(ghost.spline) : null;
  return p ? { guid: GHOST_ID, x: p.x, y: p.y } : null;
}

// The lap's three markers: a bar across the start line and a labelled disc at
// each sector line. `r` sizes them. (The lap used to be drawn in three colours
// between them; it sat off the road's band on enough tracks to look wrong, so
// the colours went and only the markers stayed.)
function SectorTrack({ geo, r, counterRotate }) {
  const upright = counterRotate ? " rotate(-90)" : "";
  const sf = geo.at(0);
  const barLen = r * 2.6;
  const rad = (sf.angle * Math.PI) / 180;
  // Along the bar (across the track), beyond its end: where the S/F label goes.
  const nx = -Math.sin(rad), ny = Math.cos(rad);
  const lab = barLen / 2 + r * 0.9;
  return (
    <g pointerEvents="none">
      <g transform={`translate(${sf.x} ${sf.y}) rotate(${sf.angle})`}>
        <rect x={-r * 0.2} y={-barLen / 2} width={r * 0.4} height={barLen} className="fill-dark" />
      </g>
      <g transform={`translate(${sf.x + nx * lab} ${sf.y + ny * lab})${upright}`}>
        <text textAnchor="middle" dominantBaseline="central" fontSize={r * 0.8} fontWeight="700" className="fill-dark font-mono">
          S/F
        </text>
      </g>
      {geo.cuts.map((f, i) => {
        const p = geo.at(f);
        return (
          <g key={i} transform={`translate(${p.x} ${p.y})${upright}`}>
            <circle r={r * 0.78} className="fill-card stroke-dark" strokeWidth={r * 0.14} />
            <text y={r * 0.03} textAnchor="middle" dominantBaseline="central" fontSize={r * 0.66} fontWeight="800" className="fill-dark font-mono">
              S{i + 2}
            </text>
          </g>
        );
      })}
    </g>
  );
}

// ---- Highlights --------------------------------------------------------------

const CORNERS_KEY = "nabs_map_corners";
const NO_CORNERS = [];
const wrap01 = (f) => ((f % 1) + 1) % 1;
// How far either side of a corner the lap is sampled to tell which way it
// bends, as a share of the lap.
const BEND_SPAN = 0.006;

// "T4 Roggia", "T4" or "Roggia".
function cornerLabel(c) {
  return [c.turn != null ? `T${c.turn}` : "", c.name || ""].filter(Boolean).join(" ");
}

// A circuit's corners for the map, and the name the site knows it by: asked
// once per track, by the AC id first and by the track's name when that
// spelling places nothing.
const NO_PROFILE = { corners: NO_CORNERS, name: "" };
function useCorners(trackId, track, layout) {
  const [profile, setProfile] = useState(NO_PROFILE);
  useEffect(() => {
    setProfile(NO_PROFILE);
    const names = [...new Set([trackId, track].filter(Boolean))];
    if (!names.length) return undefined;
    let live = true;
    (async () => {
      for (const name of names) {
        try {
          const res = await api.trackProfile(name, layout || "");
          if (!live) return;
          if (Array.isArray(res?.corners) && res.corners.length) {
            setProfile({ corners: res.corners, name: typeof res.name === "string" ? res.name : "" });
            return;
          }
        } catch {
          /* no corners, no button */
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [trackId, track, layout]);
  return profile;
}

// A five-pointed star around the origin, as an SVG points list.
function starPoints(R) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const d = i % 2 ? R * 0.45 : R;
    pts.push(`${(Math.cos(a) * d).toFixed(2)},${(Math.sin(a) * d).toFixed(2)}`);
  }
  return pts.join(" ");
}

// A corner's highlight, if it has one.
const hasHighlight = (c) => !!(c.title || c.story || c.image);

// The highlights on the map: a starred disc in the series colour beside each
// corner that has one, on the outside of the bend so it does not sit on the
// cars going through. `at` finds a share of the
// lap on the drawn circuit; `tips` is what the map around it does with them.
// A disc that would leave the picture (`w` by `h`) on the outside goes on the
// inside instead: circuits are drawn right up to the edge.
function CornerMarks({ corners, at, r, w, h, counterRotate, tips }) {
  const upright = counterRotate ? "rotate(-90)" : undefined;
  return (
    <g>
      {corners.map((c) => {
        const f = c.at / 100;
        const a = at(wrap01(f - BEND_SPAN));
        const p = at(wrap01(f));
        const b = at(wrap01(f + BEND_SPAN));
        // From the corner towards the line between its two neighbours is the
        // inside; the disc goes the other way. On a straight bit, to one side.
        let ox = p.x - (a.x + b.x) / 2;
        let oy = p.y - (a.y + b.y) / 2;
        const bend = Math.hypot(ox, oy);
        const run = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        if (bend < run * 0.02) {
          ox = -(b.y - a.y) / run;
          oy = (b.x - a.x) / run;
        } else {
          ox /= bend;
          oy /= bend;
        }
        const reach = r * 2.1;
        const fits = (sx, sy) => {
          const x = p.x + sx * reach, y = p.y + sy * reach;
          return x > r * 1.2 && y > r * 1.2 && x < w - r * 1.2 && y < h - r * 1.2;
        };
        if (!fits(ox, oy) && fits(-ox, -oy)) {
          ox = -ox;
          oy = -oy;
        }
        const open = tips.openAt === c.at;
        return (
          <g
            key={c.at}
            transform={`translate(${p.x + ox * reach} ${p.y + oy * reach})`}
            style={{ cursor: "pointer" }}
            role="button"
            aria-label={`Highlight: ${c.title || cornerLabel(c)}`}
            onMouseEnter={() => tips.onEnter(c.at)}
            onMouseLeave={() => tips.onLeave(c.at)}
            onClick={(ev) => {
              ev.stopPropagation();
              tips.onToggle(c.at);
            }}
          >
            <g transform={upright}>
              {/* a roomier target than the disc itself */}
              <circle r={r * 1.5} fill="transparent" stroke="none" />
              <circle
                ref={tips.register(c.at)}
                r={r * (open ? 1.15 : 1)}
                className="fill-brand stroke-card"
                strokeWidth={r * 0.14}
              />
              <polygon points={starPoints(r * 0.62)} className="fill-onbrand" style={{ pointerEvents: "none" }} />
            </g>
          </g>
        );
      })}
    </g>
  );
}

// The card for the highlight being pointed at: the picture, the title, which
// corner it was, the story. Kept on its disc every frame, since the map under it moves
// while a car is being followed; above the disc where there is room, else
// below, and inside the map's box left to right. Never in the way of a click.
function CornerCard({ corner, markerOf, boxRef }) {
  const ref = useRef(null);
  useEffect(() => {
    let raf;
    const place = () => {
      const el = markerOf(corner.at);
      const box = boxRef.current;
      const card = ref.current;
      if (el && box && card) {
        const m = el.getBoundingClientRect();
        const b = box.getBoundingClientRect();
        const cx = m.left + m.width / 2 - b.left;
        const cy = m.top + m.height / 2 - b.top;
        const w = card.offsetWidth;
        const h = card.offsetHeight;
        const x = Math.min(Math.max(8, cx - w / 2), Math.max(8, b.width - w - 8));
        const above = m.top - b.top - h - 8;
        const y = above >= 4 ? above : m.bottom - b.top + 8;
        card.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
        // The followed car took the map somewhere else: no card for a corner
        // that is not in view.
        card.style.visibility = cx < 0 || cy < 0 || cx > b.width || cy > b.height ? "hidden" : "visible";
      }
      raf = requestAnimationFrame(place);
    };
    raf = requestAnimationFrame(place);
    return () => cancelAnimationFrame(raf);
  }, [corner.at, markerOf, boxRef]);
  return (
    <div
      ref={ref}
      role="status"
      className="pointer-events-none absolute left-0 top-0 z-20 w-64 max-w-[calc(100%-1rem)] overflow-hidden rounded-xl border border-border bg-card text-dark shadow-lift"
      style={{ visibility: "hidden" }}
    >
      {corner.image && <img src={corner.image} alt="" className="block max-h-44 w-full object-cover" />}
      <div className="px-3 py-2">
        <div className="font-display text-sm font-extrabold uppercase leading-tight">{corner.title || cornerLabel(corner)}</div>
        {corner.title && <div className="mt-0.5 font-mono text-[10px] uppercase tracking-wider text-light">{cornerLabel(corner)}</div>}
        {corner.story && <p className="mt-1 text-sm leading-snug text-medium">{corner.story}</p>}
      </div>
    </div>
  );
}

// Sector lines as the board sends them, or null when they are not two sane
// shares of the lap in order.
// How long the 2D map takes to fade into the 3D view, the 3D camera holding
// the view from straight above until it has.
const REVEAL_MS = 450;

const CAMERA_VIEWS = [
  { key: "chase", label: "Chase" },
  { key: "tv", label: "TV" },
  { key: "heli", label: "Heli" },
];

function validLines(lines) {
  if (!Array.isArray(lines) || lines.length !== 2) return null;
  const [a, b] = lines.map(Number);
  return Number.isFinite(a) && Number.isFinite(b) && a > 0 && a < b && b < 100 ? [a, b] : null;
}

// A contact on the map (TV board, race control only), for the few seconds
// after it happened: the same explosion the server manager's own map uses
// (its splosion.gif, MIT, see public/race-control/), and then nothing. Drawn
// under the cars, so the cars stay clickable.
const SPLOSION = "/race-control/splosion.gif";
function IncidentMark({ x, y, r, inc }) {
  const size = r * 6;
  return (
    <g transform={`translate(${x} ${y})`}>
      <title>{inc.title}</title>
      <image href={SPLOSION} x={-size / 2} y={-size / 2} width={size} height={size} className="rc-burst" />
    </g>
  );
}

// Project a world position onto the map.png's intrinsic pixel space. This is the
// server manager's own live-map formula, lifted from its client verbatim:
//   pixel = (world + offset) / scale_factor + padding
// No axis flips — validated against captured on-track telemetry, which lands
// exactly on the drawn band this way (an earlier Y-flip only grazed it by luck).
function projectXZ(x, z, map) {
  const pad = map.padding || 0;
  return map.affine
    ? [map.affine[0] * x + map.affine[2] * z + map.affine[4], map.affine[1] * x + map.affine[3] * z + map.affine[5]]
    : [(x + map.xOffset) / map.scaleFactor + pad, (z + map.zOffset) / map.scaleFactor + pad];
}

// Tall maps lie down: like the server manager's own live map (which rotates
// anything with height/width > 1.07), a portrait circuit turns 90° so the panel
// stays a sensible landscape instead of a skyscraper of empty margin.
const ROTATE_RATIO = 1.07;

function RealTrackMap({ cars, map, matchFn, onPositions, focusGuid, zoom, onFocus, server = null, className = "", onImageError, aerial = false, aerialLoaded = false, onAerialLoad, loadAerial = false, aerialMap, incidents = null, line = null, sectorLines = null, ghost = null, corners = null, tips = null }) {
  const W = map.width;
  const H = map.height;
  const rotated = H / W > ROTATE_RATIO;
  // Project the aerial into the existing map's coordinates. Cars and camera
  // never remount or change coordinate systems when switching backgrounds.
  const [a, b, c, d, e, f] = aerialMap?.affine || [1, 0, 0, 1, 0, 0];
  const det = a * d - b * c;
  const scale = map.scaleFactor;
  const pad = map.padding || 0;
  const aerialTransform = `matrix(${d / det / scale} ${-b / det / scale} ${-c / det / scale} ${a / det / scale} ${(c * f - d * e) / det / scale + map.xOffset / scale + pad} ${(b * e - a * f) / det / scale + map.zOffset / scale + pad})`;
  const showAerial = aerial && aerialLoaded;
  // The calibration as a value that only changes when the numbers do: the
  // board hands over a fresh `map` object every tick, and the sector line
  // below should not be re-projected for nothing.
  const affineKey = map.affine ? map.affine.join(",") : "";
  const cal = useMemo(
    () => ({
      scaleFactor: map.scaleFactor,
      xOffset: map.xOffset,
      zOffset: map.zOffset,
      padding: map.padding,
      affine: affineKey ? affineKey.split(",").map(Number) : null,
    }),
    [map.scaleFactor, map.xOffset, map.zOffset, map.padding, affineKey]
  );
  const dots = useMemo(
    () =>
      (cars || [])
        .filter((car) => car.pos)
        .map((car) => {
          const [x, y] = projectXZ(car.pos.x, car.pos.z, cal);
          return toDot(car, x, y, matchFn);
        }),
    [cars, cal, matchFn]
  );
  const project = useCallback((x, z) => projectXZ(x, z, cal), [cal]);
  // The pit window's ring: at the car's own past position when there is one,
  // else on the AI line at that share of the lap.
  const lineGeo = useMemo(() => (line ? lineGeometry([...line, line[0]].map(([x, z]) => projectXZ(x, z, cal))) : null), [line, cal]);
  const ghostDot = useMemo(
    () =>
      ghostDotFor(
        ghost,
        (p) => {
          const [x, y] = projectXZ(p.x, p.z, cal);
          return { x, y };
        },
        lineGeo ? (s) => lineGeo.at(s) : null
      ),
    [ghost, cal, lineGeo]
  );
  const smoothDots = useMemo(() => (ghostDot ? [...dots, ghostDot] : dots), [dots, ghostDot]);
  const { register, camRef } = useSmoothCars({ dots: smoothDots, focusGuid, zoom, camInfo: { w: W, h: H }, onPositions, project });
  const [svgEl, setSvgEl] = useState(null);
  const fit = useFitScale(svgEl, rotated ? H : W, rotated ? W : H);
  // The circuit-relative size is what the markers had before the map is
  // measured, and what incidents keep.
  const rBase = Math.max(W, H) * 0.014;
  const r = markerRadius(fit, rBase);
  const tags = useTags({ dots, focusGuid, zoom, r, rotated, H });
  // The sector markers' line: the AI line, projected like the cars.
  const geo = useMemo(
    () => (line && sectorLines ? sectorGeometry([...line, line[0]].map(([x, z]) => projectXZ(x, z, cal)), sectorLines) : null),
    [line, sectorLines, cal]
  );
  return (
    <div className={`live-map overflow-hidden rounded-xl ${className}`}>
      {/* Width-driven: the SVG takes its height from the (rotated) aspect ratio,
          so the card hugs the map instead of stretching to a tall empty box.
          The max-height only caps a very wide column. */}
      <svg
        ref={setSvgEl}
        viewBox={rotated ? `0 0 ${H} ${W}` : `0 0 ${W} ${H}`}
        preserveAspectRatio="xMidYMid meet"
        className="mx-auto block h-auto max-h-[70vh] w-full"
        role="img"
        aria-label={`Live track map, ${dots.length} cars`}
        onClick={() => onFocus(null)}
      >
        {/* One group carries the rotation, so image and cars turn together. */}
        <g transform={rotated ? `translate(${H} 0) rotate(90)` : undefined}>
          {/* The camera group, driven per-frame by useSmoothCars. */}
          <g ref={camRef}>
            {/* Which server's circuit to draw. `server` is the Live page's
                switch and wins; without it the series' own assignment decides,
                exactly as before. Getting this wrong is not subtle: the cars
                would run around a different track from the one they are on. */}
            <image
              className="transition-opacity duration-500 ease-in-out motion-reduce:transition-none"
              style={{ opacity: showAerial ? 0 : 1 }}
              href={`/api/live/map.png?v=${map.ver || 0}${(() => {
                const slug = /^\/s\/([^/]+)/.exec(window.location.pathname)?.[1];
                const parts = [];
                if (slug) parts.push(`series=${encodeURIComponent(slug)}`);
                if (server) parts.push(`server=${encodeURIComponent(server)}`);
                return parts.length ? `&${parts.join("&")}` : "";
              })()}`}
              width={W}
              height={H}
            />
            {loadAerial && (
              <image
                href={aerialMap.image}
                width={aerialMap.width}
                height={aerialMap.height}
                transform={aerialTransform}
                style={{ filter: "none", opacity: showAerial ? 1 : 0, pointerEvents: "none" }}
                className="transition-opacity duration-500 ease-in-out motion-reduce:transition-none"
                onLoad={onAerialLoad}
                onError={onImageError}
              />
            )}
            <g opacity={showAerial ? 1 : 0} className="transition-opacity duration-500 motion-reduce:transition-none" pointerEvents="none">
              {(aerialMap?.gates || []).map(gate => {
                const point = ([x, z]) => [(x + map.xOffset) / scale + pad, (z + map.zOffset) / scale + pad];
                const left = point(gate.l), right = point(gate.r);
                const x = (left[0] + right[0]) / 2, y = (left[1] + right[1]) / 2;
                const label = gate.index === 0 ? "START / FINISH" : `S${gate.index}`;
                return <g key={gate.index} aria-label={label}>
                  <line x1={left[0]} y1={left[1]} x2={right[0]} y2={right[1]} stroke="#111827" strokeWidth={rBase * 0.5} />
                  <line x1={left[0]} y1={left[1]} x2={right[0]} y2={right[1]} stroke={gate.index === 0 ? "white" : "#ffcf73"} strokeWidth={rBase * 0.23} />
                  <g transform={`translate(${x} ${y})${rotated ? " rotate(-90)" : ""}`}>
                    <text y={rBase * 1.7} textAnchor="middle" fill="white" stroke="#111827" strokeWidth={rBase * 0.22} paintOrder="stroke" fontSize={rBase * 1.15} fontWeight="700">{label}</text>
                  </g>
                </g>;
              })}
            </g>
            {/* The satellite view has its own start line and sector gates
                (above), so the coloured lap steps aside for it. */}
            {geo && (
              <g opacity={showAerial ? 0 : 1} className="transition-opacity duration-500 motion-reduce:transition-none">
                <SectorTrack geo={geo} r={(r * 0.9) / (focusGuid ? Math.sqrt(zoom) : 1)} counterRotate={rotated} />
              </g>
            )}
            {corners && lineGeo && (
              <CornerMarks corners={corners} at={lineGeo.at} w={W} h={H} r={(r * 0.9) / (focusGuid ? Math.sqrt(zoom) : 1)} counterRotate={rotated} tips={tips} />
            )}
            {(incidents || []).map((inc) => {
              if (inc.x == null || inc.z == null) return null;
              const [x, y] = projectXZ(inc.x, inc.z, cal);
              return <IncidentMark key={inc.id} x={x} y={y} r={rBase / (focusGuid ? Math.sqrt(zoom) : 1)} inc={inc} />;
            })}
            {ghostDot && (
              <PitGhost x={ghostDot.x} y={ghostDot.y} r={r} traffic={!!ghost?.traffic} counterRotate={rotated} registerRef={register(GHOST_ID)} />
            )}
            {dots.map((dot) => (
              <CarMarker
                key={dot.guid}
                d={dot}
                r={r}
                spot={tags.get(dot.guid)}
                isFocusTarget={dot.guid === focusGuid}
                counterRotate={rotated}
                onFocus={onFocus}
                registerRef={register(dot.guid)}
                aerial={showAerial}
              />
            ))}
          </g>
        </g>
      </svg>
    </div>
  );
}

// How finely the outline is sampled for its sector colours. The outlines are
// smooth hand-drawn curves; a few hundred points is more than a screen shows.
const OUTLINE_SAMPLES = 360;

// The stylised circuit outline with cars placed by walking the SVG path.
// Known, accepted approximation: the stored path's start point and winding
// direction aren't guaranteed to match the real start/finish or driving
// direction, so the positions are indicative. Unknown tracks render nothing.
// The sector colours walk the same path by the same share of the lap, so they
// agree with where the cars are drawn, approximation and all.
function StylisedTrackMap({ track, trackId, cars, onPositions, matchFn, focusGuid, zoom, onFocus, className = "", incidents = null, sectorLines = null, ghost = null }) {
  // The same resolver the card around this map uses to decide there IS an
  // outline to show. It used to be the plain lookup, which knows "Most" but
  // not "NABS Autodrom Most (no chicane)" — so the card promised a map and
  // this drew nothing, every time the real map was missing. (2026-09-04.)
  const circuit = circuitForLive(track, trackId);
  const pathRef = useRef(null);
  const [len, setLen] = useState(0);

  useEffect(() => {
    if (pathRef.current) setLen(pathRef.current.getTotalLength() || 0);
  }, [circuit?.path]);

  const dots = useMemo(() => {
    if (!len || !pathRef.current) return [];
    return (cars || []).map((car) => {
      const s = (((Number(car.spline) || 0) % 1) + 1) % 1;
      const pt = pathRef.current.getPointAtLength(s * len);
      return toDot(car, pt.x, pt.y, matchFn);
    });
  }, [cars, len, matchFn]);

  const geo = useMemo(() => {
    if (!len || !pathRef.current || !sectorLines) return null;
    const pts = [];
    for (let i = 0; i <= OUTLINE_SAMPLES; i++) {
      const p = pathRef.current.getPointAtLength((i / OUTLINE_SAMPLES) * len);
      pts.push([p.x, p.y]);
    }
    return sectorGeometry(pts, sectorLines);
  }, [len, sectorLines]);

  const [, , vwRaw, vhRaw] = (circuit?.box || "0 0 100 100").split(/\s+/).map(Number);
  const vw = vwRaw || 100;
  const vh = vhRaw || 100;
  // Portrait outlines lie down, exactly like the real map does (ROTATE_RATIO):
  // Monza is drawn tall, and stood upright in a landscape box it came out a
  // thin column with half the card empty either side of it.
  const rotated = vh / vw > ROTATE_RATIO;
  // The pit window's ring, walked along the outline like the cars are.
  const ghostDot = useMemo(
    () =>
      len && pathRef.current
        ? ghostDotFor(ghost, null, (s) => pathRef.current.getPointAtLength((((s % 1) + 1) % 1) * len))
        : null,
    [ghost, len]
  );
  const smoothDots = useMemo(() => (ghostDot ? [...dots, ghostDot] : dots), [dots, ghostDot]);
  // Along the outline, by the spline — the same walk as the dots above.
  const project = useCallback(
    (x, z, spline) => {
      if (!len || !pathRef.current) return null;
      const pt = pathRef.current.getPointAtLength(((((Number(spline) || 0) % 1) + 1) % 1) * len);
      return [pt.x, pt.y];
    },
    [len]
  );
  const { register, camRef } = useSmoothCars({ dots: smoothDots, focusGuid, zoom, camInfo: { w: vw, h: vh }, onPositions, project });
  const [svgEl, setSvgEl] = useState(null);
  const fit = useFitScale(svgEl, rotated ? vh : vw, rotated ? vw : vh);
  // Car size off the box's DIAGONAL, not its width, until the map is measured.
  // Off the width, a wide, flat circuit (Most's box is twice as wide as it is
  // tall) got cars twice the size of a tall one's relative to the track around
  // them. The diagonal treats both shapes alike.
  const diag = Math.hypot(vw, vh);
  const rBase = diag * 0.018;
  const r = markerRadius(fit, rBase);
  const tags = useTags({ dots, focusGuid, zoom, r, rotated, H: vh });

  if (!circuit) return null;

  return (
    <svg
      ref={setSvgEl}
      viewBox={rotated ? `0 0 ${vh} ${vw}` : circuit.box || "0 0 100 100"}
      preserveAspectRatio="xMidYMid meet"
      className={className}
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={`Live track map, ${dots.length} cars`}
      onClick={() => onFocus(null)}
    >
      {/* One group carries the rotation, as on the real map. */}
      <g transform={rotated ? `translate(${vh} 0) rotate(90)` : undefined}>
      <g ref={camRef}>
        {/* the outline itself — quiet, so the cars read as the foreground.
            Quiet is not invisible, though: drawn in the border colour it was a
            pale grey line on a white card in the light theme, and the cars
            looked scattered over nothing. The faint text tone is a mid grey in
            both themes, so the circuit reads on either ground. */}
        <path
          ref={pathRef}
          d={circuit.path}
          fill="none"
          stroke="currentColor"
          // Screen pixels (non-scaling stroke), so the road is the same
          // weight whatever the box or the zoom. Derived from the car size it
          // came out at 1.4px and vanished under the cars on a wide circuit.
          strokeWidth={3.5}
          strokeLinejoin="round"
          strokeLinecap="round"
          className="text-faint"
          vectorEffect="non-scaling-stroke"
          opacity={0.6}
        />
        {geo && <SectorTrack geo={geo} r={(r * 0.9) / (focusGuid ? Math.sqrt(zoom) : 1)} counterRotate={rotated} />}
        {len > 0 &&
          pathRef.current &&
          (incidents || []).map((inc) => {
            if (inc.spline == null) return null;
            const pt = pathRef.current.getPointAtLength((((inc.spline % 1) + 1) % 1) * len);
            return <IncidentMark key={inc.id} x={pt.x} y={pt.y} r={rBase / (focusGuid ? Math.sqrt(zoom) : 1)} inc={inc} />;
          })}
        {ghostDot && (
          <PitGhost x={ghostDot.x} y={ghostDot.y} r={r} traffic={!!ghost?.traffic} counterRotate={rotated} registerRef={register(GHOST_ID)} />
        )}
        {dots.map((d) => (
          <CarMarker
            key={d.guid}
            d={d}
            r={r}
            spot={tags.get(d.guid)}
            isFocusTarget={d.guid === focusGuid}
            counterRotate={rotated}
            onFocus={onFocus}
            registerRef={register(d.guid)}
          />
        ))}
      </g>
      </g>
    </svg>
  );
}

// Cockpit panel for the followed car: who it is, speed (with a bar against the
// fastest speed anyone has done this session), gear and revs, DRS while it is
// open. Board values (700ms tick) paint the first numbers; the follow
// fast-lane (onCarTelemetry) then overwrites them with every telemetry message
// the race server sends — same immediacy as the server manager's own live map.
// Kept as its own component so those frames re-render this panel alone, not
// the whole map. A car in the garage carries no telemetry and shows the name
// alone rather than stale numbers.
function FollowHud({ car, name, color, vmax, onCarTelemetry, onClose, className = "" }) {
  const [tel, setTel] = useState(null);
  useEffect(() => {
    setTel(null); // switching cars: never show the previous car's numbers
    if (!onCarTelemetry) return undefined;
    return onCarTelemetry((t) => {
      if (t.guid === car.guid) setTel(t);
    });
  }, [car.guid, onCarTelemetry]);
  const speed = tel?.speedKmh ?? car.speedKmh;
  const gear = tel?.gear ?? car.gear;
  const rpm = tel?.rpm ?? car.rpm;
  const pct = speed != null && vmax > 0 ? Math.min(100, (speed / vmax) * 100) : null;
  const stat = "shrink-0 border-l border-white/15 pl-3";
  const unit = "font-mono text-[9px] font-normal uppercase text-white/50";
  return (
    <div className={`items-center gap-3 rounded-xl bg-ink/90 px-3 py-2 text-white shadow-lift backdrop-blur ${className}`}>
      <span className="h-8 w-1 shrink-0 rounded-full" style={{ background: color }} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="font-mono text-[9px] font-bold uppercase tracking-[0.2em] text-white/50">Following</div>
        <div className="truncate font-display text-sm font-extrabold uppercase leading-tight">{name}</div>
      </div>
      {speed != null && (
        <div className={stat}>
          <div className="font-mono text-lg font-bold leading-none tabular-nums">
            {speed}
            <span className={`ml-1 ${unit}`}>km/h</span>
          </div>
          {pct != null && (
            <div className="mt-1 h-1 w-16 overflow-hidden rounded-full bg-white/15">
              <div className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-amber-400 to-red-500" style={{ width: `${pct}%` }} />
            </div>
          )}
        </div>
      )}
      {gear != null && (
        <div className={`${stat} text-center`}>
          <div className="font-mono text-lg font-bold leading-none tabular-nums">{gearLabel(gear)}</div>
          <div className={`mt-1 ${unit}`}>gear</div>
        </div>
      )}
      {rpm != null && (
        <div className={`${stat} hidden text-center sm:block`}>
          <div className="font-mono text-lg font-bold leading-none tabular-nums">{rpm.toLocaleString("en-GB")}</div>
          <div className={`mt-1 ${unit}`}>rpm</div>
        </div>
      )}
      {car.drs && <span className="shrink-0 rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] font-bold">DRS</span>}
      <button
        type="button"
        onClick={onClose}
        title="Stop following"
        aria-label="Stop following"
        className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-white/10 transition hover:bg-white/20"
      >
        <X className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
      </button>
    </div>
  );
}

// Everything the pit window needs, worked out per board update: whose car it
// is about, the progress history it reads (createProgressTracker), the stop
// cost, and the answer. `ghost` is what the map draws, null for no ring.
//
// Whose car: the one being followed, else the last one picked (the ring stays
// on it after the follow ends, so it does not blink away), else the viewer's
// own.
function usePitWindowState({ pitWindow, cars, focusGuid, pickGuid, trackId, matchFn }) {
  const on = !!pitWindow;
  const ownGuids = useOwnLiveGuids(cars, on);
  // The stop cost is decided on the page (usePitLoss, set in the header).
  const loss = pitWindow?.loss || null;
  const lossMs = loss?.ms ?? 0;
  const [shown, setShown] = usePitWindowShown();
  const tracker = useRef(null);
  if (!tracker.current) tracker.current = createProgressTracker();
  useEffect(() => tracker.current.clear(), [trackId]);

  const own = on ? (cars || []).find((c) => ownGuids.includes(c.guid) && c.onTrack) || null : null;
  const find = (g) => (g ? (cars || []).find((c) => c.guid === g && c.onTrack) : null);
  const subject = on ? find(focusGuid) || find(pickGuid) || own : null;
  // Fed on every board, whether or not anybody is looking at the panel: the
  // ring is only as good as the history behind it. `fed` is when new data
  // last arrived, and only moves then: a re-render with the same board must
  // give the same ring, or the ring steps forward between real updates and
  // the glide on the map turns into stop-and-go.
  const fedAt = useRef(0);
  const fed = useMemo(() => {
    if (!on) return 0;
    const now = Date.now();
    if (tracker.current.update(cars, now)) fedAt.current = now;
    return fedAt.current;
  }, [on, cars]);
  const win = useMemo(
    () =>
      subject && lossMs ? computePitWindow({ cars, subjectGuid: subject.guid, lossMs, tracker: tracker.current, now: fed }) : null,
    [subject, cars, lossMs, fed]
  );
  const ghost = useMemo(
    () =>
      win && !win.inLane
        ? { spline: win.spline, pos: win.pos || positionAtSpline(tracker.current, win.spline), traffic: win.traffic }
        : null,
    [win]
  );
  // Who a car is as the league knows them: name, team, team colour.
  const infoOf = useCallback((n) => {
    const m = matchFn ? matchFn(n) : null;
    return { name: m?.nabsName || n.name, team: m?.teamName || null, color: m?.teamColor || "#94a3b8" };
  }, [matchFn]);
  const nameOf = useCallback((n) => infoOf(n).name, [infoOf]);
  const isOwn = !!subject && ownGuids.includes(subject.guid);
  const who = subject ? (isOwn ? "You" : nameOf(subject)) : "";
  return { subject, win, ghost, loss, shown, setShown, infoOf, who, canShowMine: !!own && !isOwn, driving: !!own };
}

// Picks the real map when calibration is present, else the stylised outline.
// Owns the focus + zoom state so they survive a map-mode change mid-session.
// `className` dresses the map itself; `wrapClassName` REPLACES the frame around
// it — the zoom buttons and the follow panel hang off the box inside it, so a
// caller that wants the map to fill a box has to say so HERE. It used to be the
// map alone that was told, and this wrapper sat between them with no height of
// its own: the map's `h-full` then had nothing to be a percentage OF (see the
// TV board). Replaced rather than added to, because the default `relative` and
// a caller's `absolute` are the same property and the stylesheet, not the class
// string, decides which of the two wins. Whatever a caller passes has to keep
// this element positioned.
//
// `pitWindow` ({ loss }, race only; loss is usePitLoss, set in the page
// header) turns on the pit window: a dashed ring where the picked car (or the
// viewer's own) would rejoin after a stop, and a panel under the map saying
// where that is and among whom. While it is on, clicking a car
// picks it without zooming: the map stays on the whole circuit, so car and
// ring are both in view. + still zooms in on purpose, and − back out to the
// whole circuit. Without it the map is exactly what it was.
//
// `three` swaps the 2D map for the 3D view (LiveTrack3D.jsx) in the same box,
// and `onDimension("2d" | "3d")` puts the switch for it under the map; without
// it (the TV board) there is no 3D. The followed car is the same in both, so a
// name clicked in the tables puts the 3D camera behind that car too.
export default function LiveTrackMap({ track, trackId = null, layout = "", cars, matchFn, map, follow, onCarTelemetry, onPositions = null, server = null, className = "", wrapClassName = "", incidents = null, sectorLines = null, focusGuid: focusProp = null, onFocusChange = null, pitWindow = null, three = false, onDimension = null, boardTime = null, demo = false, isRace = false }) {
  // Which car the camera follows. The map keeps that itself, unless the page
  // around it does (onFocusChange): the Live page lets a click on a driver's
  // name in its tables put the map on them, so the choice has to live there.
  const [focusOwn, setFocusOwn] = useState(null);
  const focusGuid = onFocusChange ? focusProp : focusOwn;
  const setFocusGuid = onFocusChange || setFocusOwn;
  const [pickGuid, setPickGuid] = useState(null);
  useEffect(() => {
    if (focusGuid) setPickGuid(focusGuid);
  }, [focusGuid]);
  const pit = usePitWindowState({ pitWindow, cars, focusGuid, pickGuid, trackId: trackId || track, matchFn });
  const [zoom, setZoom] = useState(ZOOM_DEFAULT);
  // With the pit window on the map stays on the whole circuit until somebody
  // asks for a close-up with +. A new pick starts on the whole circuit again.
  const [closeUp, setCloseUp] = useState(false);
  useEffect(() => setCloseUp(false), [focusGuid]);
  const wholeMap = !!pitWindow && !closeUp;
  const shownZoom = wholeMap ? 1 : zoom;
  // The 3D view's camera for a followed car (CAMERA_VIEWS).
  const [camView, setCamView] = useState("chase");
  // The way in to 3D: `shown3d` once its first picture is there (the 2D map
  // then fades out over it), `twoGone` once the 2D map has, and both cleared
  // whenever the switch moves.
  const [shown3d, setShown3d] = useState(false);
  const [twoGone, setTwoGone] = useState(false);
  const [threeWas, setThreeWas] = useState(three);
  if (threeWas !== three) {
    setThreeWas(three);
    setShown3d(false);
    setTwoGone(false);
  }
  const reveal3d = useCallback(() => setShown3d(true), []);
  useEffect(() => {
    if (!shown3d) return undefined;
    const t = setTimeout(() => setTwoGone(true), REVEAL_MS + 50);
    return () => clearTimeout(t);
  }, [shown3d]);
  const threeShown = three && shown3d;
  const fillBox = wrapClassName ? "h-full w-full" : "";
  const [mapMode, setMapMode] = useState("track");
  const [imageFailed, setImageFailed] = useState(false);
  const [aerialLoaded, setAerialLoaded] = useState(false);
  const [loadAerial, setLoadAerial] = useState(false);
  const aerialMap = aerialForTrack(trackId, track);
  const aerialAvailable = !!aerialMap && !!map?.scaleFactor;
  const aerial = aerialAvailable && mapMode === "aerial" && !imageFailed;
  useEffect(() => { setMapMode("track"); setImageFailed(false); setAerialLoaded(false); setLoadAerial(false); }, [trackId, track, server, map?.ver]);
  // The followed car left the server -> drop the focus rather than staring at
  // an empty patch of tarmac.
  const focusedCar = focusGuid ? (cars || []).find((c) => c.guid === focusGuid) : null;
  // The number a car goes by, the one the Driving Now table gives it: the
  // running order in a race, the classification otherwise.
  const rankOf = useCallback((c) => (c.isSafetyCar ? "SC" : (isRace ? c.racePosition : null) ?? c.position ?? "–"), [isRace]);
  // Who the 3D camera can be sent to: the cars out on track, as Driving Now
  // lists them, in its order. A car sitting in the pits or the garage is not
  // in the list (the followed one stays, so the choice does not go blank
  // while it stops).
  const followable = useMemo(() => {
    const out = (cars || []).filter((c) => c.onTrack || (focusedCar && c.guid === focusedCar.guid));
    const n = (c) => (c.isSafetyCar ? -1 : Number(rankOf(c)) || 999);
    return out.sort((a, b) => n(a) - n(b));
  }, [cars, focusedCar, rankOf]);
  useEffect(() => {
    if (focusGuid && !focusedCar) setFocusGuid(null);
  }, [focusGuid, focusedCar]);
  // A viewer driving in this race has speed, gear and revs on their own
  // screen already, so the cockpit panel stays away for them. Everybody
  // watching rather than driving keeps it.
  const cockpit = !(pitWindow && (pit.driving || pitWindow.asDriver));
  // Tell the backend which car this viewer follows, so its cockpit numbers
  // arrive on the fast-lane instead of the 700ms tick. Cleared on unmount.
  // Nothing to stream for with the cockpit panel away.
  const streamGuid = cockpit ? focusGuid : null;
  useEffect(() => {
    follow?.(streamGuid);
    return () => follow?.(null);
  }, [streamGuid, follow]);

  const real = map && map.width && map.height && map.scaleFactor;
  // Kept as the same array while the two numbers stay put, so the outline is
  // not re-sampled on every board tick.
  const [lineA, lineB] = Array.isArray(sectorLines) ? sectorLines : [];
  const lines = useMemo(() => validLines([lineA, lineB]), [lineA, lineB]);
  const line = useTrackLine(real ? map.ver ?? 0 : null, server);
  // The stylised outline: what the 3D view lays its road along where the
  // race server publishes no line.
  const outline = useMemo(() => circuitForLive(track, trackId), [track, trackId]);
  const can3d = !!onDimension && (three || !!line || !!outline?.path);
  const nameOf = (c) => matchFn?.(c)?.nabsName || c.name;
  const focusMatch = focusedCar && matchFn ? matchFn(focusedCar) : null;
  const focusName = focusedCar ? focusMatch?.nabsName || focusedCar.name : null;
  const focusColor = focusMatch?.teamColor || "#94a3b8";
  // The speed bar's full scale: the fastest anyone has gone this session.
  const vmax = Math.max(0, ...(cars || []).map((c) => Number(c.topSpeed) || 0));
  const zoomStep = (dir) => {
    if (pitWindow) {
      if (wholeMap) {
        if (dir > 0) {
          setZoom(ZOOM_MIN);
          setCloseUp(true);
        }
        return;
      }
      if (dir < 0 && zoom <= ZOOM_MIN * 1.01) {
        setCloseUp(false);
        return;
      }
    }
    setZoom((z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, dir > 0 ? z * 1.4 : z / 1.4)));
  };
  // Highlights: the corners with a moment from the past, shown when the
  // viewer turns them on (remembered on this device). `tipAt` is the corner whose card is open,
  // `pinned` whether a tap opened it (it then stays until the next tap).
  const { corners: allCorners, name: circuitName } = useCorners(trackId, track, layout);
  // Placed along the real map's own line, so only once that is there.
  const corners = useMemo(() => (real && line ? allCorners.filter(hasHighlight) : NO_CORNERS), [real, line, allCorners]);
  // A missing highlight can be suggested wherever one could be shown.
  const canSuggest = !!(real && line) && allCorners.length > 0;
  const [cornersOn, setCornersOn] = useState(() => {
    try {
      return localStorage.getItem(CORNERS_KEY) === "1";
    } catch {
      return false;
    }
  });
  const toggleCorners = () => {
    const next = !cornersOn;
    setCornersOn(next);
    setTip(null);
    try {
      if (next) localStorage.setItem(CORNERS_KEY, "1");
      else localStorage.removeItem(CORNERS_KEY);
    } catch {
      /* private mode: on for this visit only */
    }
  };
  const [tip, setTip] = useState(null); // { at, pinned }
  const cornerEls = useRef(new Map());
  const boxRef = useRef(null);
  const markerOf = useCallback((at) => cornerEls.current.get(at) || null, []);
  const tips = useMemo(
    () => ({
      openAt: tip?.at ?? null,
      register: (at) => (el) => {
        if (el) cornerEls.current.set(at, el);
        else cornerEls.current.delete(at);
      },
      onEnter: (at) => setTip((t) => (t?.pinned ? t : { at, pinned: false })),
      onLeave: (at) => setTip((t) => (t && !t.pinned && t.at === at ? null : t)),
      onToggle: (at) => setTip((t) => (t?.pinned && t.at === at ? null : { at, pinned: true })),
    }),
    [tip?.at]
  );
  const showCorners = cornersOn && corners.length > 0;
  const tipCorner = showCorners && tip ? corners.find((c) => c.at === tip.at) || null : null;
  const zoomBtn = "grid h-8 w-8 place-items-center text-medium transition hover:bg-surface2 hover:text-dark";
  const hud = (cls) => (
    <FollowHud
      car={focusedCar}
      name={focusName}
      color={focusColor}
      vmax={vmax}
      onCarTelemetry={onCarTelemetry}
      onClose={() => setFocusGuid(null)}
      className={cls}
    />
  );
  return (
    <div className={`${wrapClassName || "relative"} flex flex-col`}>
      {/* A click anywhere on the map that is not a corner closes a pinned card. */}
      <div ref={boxRef} className="relative min-h-0 flex-1" onClick={() => setTip(null)}>
      {!threeShown && tipCorner && <CornerCard corner={tipCorner} markerOf={markerOf} boxRef={boxRef} />}
      {/* 2D to 3D: the 2D map stays while the 3D view loads unseen behind
          it, then fades out over the 3D view's first picture, which shows the
          circuit as the 2D map did, from straight above (LiveTrack3D), before
          the camera swings down. The 2D map sits in the same wrapper either
          way, so switching does not build it again. */}
      {(!three || !twoGone) && (
        <div
          className={`${three && shown3d ? "pointer-events-none absolute inset-0 z-[1] opacity-0" : ""} ${fillBox} transition-opacity duration-[450ms] ease-out motion-reduce:transition-none`}
          aria-hidden={three && shown3d ? true : undefined}
        >
          {real ? (
            <RealTrackMap
              key={`${server || ""}:${map?.ver || ""}`}
              cars={cars}
              map={map}
              onPositions={onPositions}
              aerial={aerial}
              aerialMap={aerialMap}
              aerialLoaded={aerialLoaded}
              loadAerial={aerialAvailable && loadAerial}
              onAerialLoad={() => setAerialLoaded(true)}
              matchFn={matchFn}
              focusGuid={focusGuid}
              zoom={shownZoom}
              onFocus={setFocusGuid}
              server={server}
              className={className}
              incidents={incidents}
              line={line}
              sectorLines={lines}
              ghost={pit.ghost}
              corners={showCorners ? corners : null}
              tips={tips}
              onImageError={() => { setImageFailed(true); setMapMode("track"); setAerialLoaded(false); setLoadAerial(false); }}
            />
          ) : (
            <StylisedTrackMap
              track={track}
              trackId={trackId}
              cars={cars}
              onPositions={onPositions}
              matchFn={matchFn}
              focusGuid={focusGuid}
              zoom={shownZoom}
              onFocus={setFocusGuid}
              className={className}
              incidents={incidents}
              sectorLines={lines}
              ghost={pit.ghost}
            />
          )}
        </div>
      )}
      {three && (
        <div className={`${shown3d ? "" : "pointer-events-none absolute inset-0 opacity-0"} ${fillBox}`} aria-hidden={shown3d ? undefined : true}>
          <LiveTrack3D
            key={`${server || ""}:${trackId || track || ""}:${map?.ver ?? ""}`}
            cars={cars}
            boardTime={boardTime}
            match={matchFn}
            map={real ? map : null}
            server={server}
            line={real ? line : null}
            outline={outline}
            chosen={focusedCar}
            onPick={setFocusGuid}
            onPositions={onPositions}
            onFail={() => onDimension?.("2d")}
            demo={demo}
            sectorLines={lines}
            view={camView}
            fill={!!wrapClassName}
            rankOf={rankOf}
            className={className}
            rotateRatio={ROTATE_RATIO}
            onReady={reveal3d}
            revealMs={REVEAL_MS}
          />
        </div>
      )}
      {!threeShown && imageFailed && <p role="status" className="absolute bottom-2 left-2 rounded bg-black/80 px-2 py-1 text-xs text-white">Satellite image unavailable. Showing track map.</p>}
      {focusedCar && (
        <>
          {/* Floats over the map from sm up; a phone gets it under the map
              (below), where it does not cover the cars it is about. */}
          {cockpit && hud("absolute bottom-3 left-3 z-10 hidden max-w-[calc(100%-4.5rem)] sm:flex")}
          {/* zoom controls — how close the follow-camera sits (2D; the 3D
              chase camera sits at a fixed distance) */}
          {!threeShown && (
            <div className="absolute bottom-3 right-3 z-10 flex flex-col overflow-hidden rounded-lg border border-border bg-card shadow-sm">
              <button type="button" className={`${zoomBtn} border-b border-border`} onClick={() => zoomStep(1)} title="Zoom in" aria-label="Zoom in">
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
              <button type="button" className={zoomBtn} onClick={() => zoomStep(-1)} title="Zoom out" aria-label="Zoom out">
                <Minus className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </>
      )}
      </div>
      {focusedCar && cockpit && hud("mt-2 flex shrink-0 sm:hidden")}
      {/* Under the map, not on it: a control in a corner of the map sat on top
          of whichever of the circuit's corners is drawn there. The Highlights
          button and the background switch share a line, left and right; what
          belongs to the highlights (how to open one, suggesting a missing
          one) sits under the button in a small line of its own. */}
      {(can3d || (!three && (canSuggest || aerialAvailable))) && (
        <div className="mt-2 shrink-0 space-y-1.5 px-1">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            {can3d && (
              <div role="group" aria-label="Map view">
                <SlidingTabs
                  wrapClassName="inline-flex rounded-lg border border-border bg-card p-0.5 shadow-sm"
                  btnClassName="px-3 py-1.5 text-xs uppercase tracking-wide"
                  pillClassName="rounded-md bg-brand"
                  items={[{ key: "2d", label: "2D" }, { key: "3d", label: "3D" }]}
                  value={three ? "3d" : "2d"}
                  onChange={onDimension}
                />
              </div>
            )}
            {three && focusedCar && (
              // How the camera films the followed car: behind it, from
              // cameras beside the track, or from above.
              <div role="group" aria-label="Camera">
                <SlidingTabs
                  wrapClassName="inline-flex rounded-lg border border-border bg-card p-0.5 shadow-sm"
                  btnClassName="px-2.5 py-1.5 text-xs uppercase tracking-wide"
                  pillClassName="rounded-md bg-brand"
                  items={CAMERA_VIEWS}
                  value={camView}
                  onChange={setCamView}
                />
              </div>
            )}
            {three ? (
              // Which car the camera rides behind: the same choice as a click
              // on a car or a name, for a car that is out of view.
              <select
                aria-label="Follow a driver"
                className="ml-auto h-[34px] min-w-0 max-w-[60%] truncate rounded-lg border border-border bg-card px-2 text-xs font-bold text-dark"
                value={focusedCar?.guid ?? ""}
                onChange={(ev) => setFocusGuid((cars || []).find((c) => String(c.guid) === ev.target.value)?.guid ?? null)}
              >
                <option value="">Whole circuit</option>
                {followable.map((c) => (
                  <option key={c.guid} value={c.guid}>
                    {rankOf(c)} · {nameOf(c)}
                  </option>
                ))}
              </select>
            ) : corners.length > 0 ? (
              <button
                type="button"
                aria-pressed={cornersOn}
                title={cornersOn ? "Hide the highlights" : "Show where something happened here in past races"}
                onClick={toggleCorners}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold uppercase tracking-wide transition ${
                  cornersOn ? "border-brand bg-brand text-onbrand" : "border-border bg-card text-medium hover:text-dark"
                }`}
              >
                <Star className="h-3.5 w-3.5" aria-hidden="true" />
                Highlights
              </button>
            ) : (
              // No highlight on this circuit yet: the link takes the button's place.
              canSuggest && <SuggestHighlight trackName={circuitName || track || ""} corners={allCorners} labelOf={cornerLabel} />
            )}
            {!three && aerialAvailable && (
              <div className="ml-auto" role="group" aria-label="Map background">
                <SlidingTabs
                  wrapClassName="inline-flex rounded-lg border border-border bg-card p-0.5 shadow-sm"
                  btnClassName="px-3 py-1.5 text-xs uppercase tracking-wide"
                  pillClassName="rounded-md bg-brand"
                  items={[{ key: "track", label: "Track" }, { key: "aerial", label: "Satellite" }]}
                  value={aerial ? "aerial" : "track"}
                  onChange={(value) => { setImageFailed(false); setMapMode(value); if (value === "aerial") setLoadAerial(true); }}
                />
              </div>
            )}
          </div>
          {!three && corners.length > 0 && canSuggest && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {cornersOn && (
                <span className="font-mono text-[10px] uppercase tracking-wider text-light">
                  Point at a star or tap it
                </span>
              )}
              <SuggestHighlight trackName={circuitName || track || ""} corners={allCorners} labelOf={cornerLabel} />
            </div>
          )}
        </div>
      )}
      {pit.subject && (
        <PitWindowPanel
          className="mt-2 shrink-0"
          open={pit.shown}
          onToggle={() => pit.setShown(!pit.shown)}
          win={pit.win}
          who={pit.who}
          loss={pit.loss}
          subject={pit.subject}
          infoOf={pit.infoOf}
          trafficMs={TRAFFIC_MS}
          onShowMine={
            pit.canShowMine
              ? () => {
                  setFocusGuid(null);
                  setPickGuid(null);
                }
              : null
          }
        />
      )}
      {!three && aerialAvailable && (
        <div className="shrink-0 px-1 pt-2 text-xs leading-relaxed text-light">
          <a href={aerialMap.sourceUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-dark">{aerialMap.source}</a>
          {" · "}<a href={aerialMap.licenseUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-dark">{aerialMap.license}</a>
          <span className="block">Cropped · positions approximate</span>
        </div>
      )}
    </div>
  );
}
