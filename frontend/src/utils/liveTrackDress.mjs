// What the live map's 3D view (liveScene3d.js) dresses the road with, and
// where its trackside cameras stand. Plain numbers in, plain numbers out, no
// three.js, so it can be tested on its own. Everything is in the circuit's
// plane (makeCircuit in liveCircuit.mjs: x, y), `metre` circuit units a metre.

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const cross = (ax, ay, bx, by) => ax * by - ay * bx;

// KERBS: red and white on the inside of every real corner, and on the outside
// as well where it is tight, as most circuits paint them. A corner is where
// the road turns tighter than KERB_RADIUS_M over a few dozen metres; shorter
// wiggles (the AI line's own noise) do not count.
const KERB_RADIUS_M = 130;
const KERB_OUTSIDE_RADIUS_M = 60;
const KERB_SPAN_M = 12; // either way, for the turn rate
const KERB_MIN_M = 9; // a kerb shorter than this is noise

// `centres`, `lefts`, `rights`: one point ({x, y}) per edge pair of a closed
// lap. Returns per pair { left, right }: whether that side gets a kerb.
export function kerbSides(centres, lefts, rights, metre) {
  const n = centres.length;
  const out = Array.from({ length: n }, () => ({ left: false, right: false }));
  if (n < 8) return out;
  let total = 0;
  for (let i = 0; i < n; i++) total += Math.hypot(centres[(i + 1) % n].x - centres[i].x, centres[(i + 1) % n].y - centres[i].y);
  const step = total / n / metre; // metres between pairs
  const k = Math.max(1, Math.round(KERB_SPAN_M / step));
  const at = (i) => centres[((i % n) + n) % n];
  const heading = (i) => Math.atan2(at(i + 1).y - at(i - 1).y, at(i + 1).x - at(i - 1).x);
  const want = (i) => {
    const turn = Math.abs(wrapAngle(heading(i + k) - heading(i - k)));
    const rate = turn / (2 * k * step); // radians per metre
    if (rate < 1 / KERB_RADIUS_M) return null;
    const a = at(i - k), c = at(i), b = at(i + k);
    const bend = cross(c.x - a.x, c.y - a.y, b.x - c.x, b.y - c.y);
    const leftSide = cross(c.x - a.x, c.y - a.y, lefts[i].x - c.x, lefts[i].y - c.y);
    const leftInside = Math.sign(leftSide) === Math.sign(bend);
    const both = rate >= 1 / KERB_OUTSIDE_RADIUS_M;
    return { left: leftInside || both, right: !leftInside || both };
  };
  const raw = Array.from({ length: n }, (_, i) => want(i));
  // Runs shorter than KERB_MIN_M are dropped, per side.
  const minRun = Math.max(2, Math.round(KERB_MIN_M / step));
  for (const side of ["left", "right"]) {
    for (let i = 0; i < n; ) {
      if (!raw[i]?.[side]) {
        i++;
        continue;
      }
      let j = i;
      while (j < n && raw[j]?.[side]) j++;
      if (j - i >= minRun) for (let q = i; q < j; q++) out[q][side] = true;
      i = j;
    }
  }
  return out;
}

// TV CAMERAS: the race server does not hand out the track's own camera file,
// so the view stands its own along the lap, a camera every TV_SPACING_M,
// TV_OFFSET_M off the middle of the road and TV_HEIGHT_M up, as broadcast
// towers stand. Each camera films its own stretch of the lap and the view
// cuts to the next one as the car leaves it. A camera is moved to the other
// side, nearer or further out, when it would stand on another part of the
// circuit (a hairpin's other leg, a parallel straight).
const TV_SPACING_M = 240;
const TV_OFFSETS_M = [26, -26, 18, -18, 38, -38];
const TV_CLEAR_M = 14;
export const TV_HEIGHT_M = 7;

// `circuit` from makeCircuit. Returns [{ s, x, y }]: camera i covers the
// lap from i/count to (i+1)/count and stands at its middle.
export function tvCameras(circuit) {
  const lapM = circuit.length / circuit.metre;
  const count = Math.max(6, Math.round(lapM / TV_SPACING_M));
  const pts = circuit.points;
  const shares = circuit.shares;
  const cams = [];
  for (let i = 0; i < count; i++) {
    const s = (i + 0.5) / count;
    let place = null;
    for (const off of TV_OFFSETS_M) {
      const p = circuit.lane(s, off * circuit.metre);
      let clear = true;
      for (let j = 0; j < pts.length - 1 && clear; j++) {
        const d = Math.abs(shares[j] - s);
        if (Math.min(d, 1 - d) * lapM < Math.abs(off) + 30) continue; // its own stretch
        if (Math.hypot(pts[j].x - p.x, pts[j].y - p.y) < TV_CLEAR_M * circuit.metre) clear = false;
      }
      if (clear) {
        place = p;
        break;
      }
    }
    cams.push({ s, ...(place || circuit.lane(s, TV_OFFSETS_M[0] * circuit.metre)) });
  }
  return cams;
}

// Which camera films a car at lap share `s`.
export function tvCameraFor(cams, s) {
  const n = cams.length;
  return ((Math.floor((((s % 1) + 1) % 1) * n) % n) + n) % n;
}

// A zoom that keeps a car about the same size on screen however far the
// camera is: the field of view (degrees) that spans `spanM` at that distance.
export function tvFov(distanceM, spanM = 16) {
  const fov = (2 * Math.atan(spanM / 2 / Math.max(1, distanceM)) * 180) / Math.PI;
  return Math.min(45, Math.max(6, fov));
}

// The camera's flight from one view to the next, eased at both ends.
export const easeInOut = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
