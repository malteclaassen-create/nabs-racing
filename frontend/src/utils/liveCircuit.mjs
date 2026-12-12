import { headingTo, travelHeading } from "./carHeading.mjs";
import { PLAYOUT_AWAY_MS } from "./livePlayout.mjs";

// Knots kept per car: the fast-lane sends one every ~200ms and the playback
// runs up to three seconds behind (livePlayout.mjs), so eight seconds of them.
const KNOTS = 40;

// A single map plane for the road and the server's X/Z coordinates.
// Arc length, not point index, determines a car's progress around the loop.
// `heights`: metres above the lap's lowest point, one per point of `line`
// (the road's height from the backend); without them the lap is flat.
export function makeCircuit(line, schematicLengthM = null, heights = null) {
  const xs = line.map(p => p[0]), zs = line.map(p => p[1]);
  const x = Math.min(...xs), z = Math.min(...zs);
  const w = Math.max(...xs) - x, h = Math.max(...zs) - z;
  const scale = 150 / Math.max(w, h);
  if (!Number.isFinite(scale)) throw new Error("Missing track geometry");
  const project = (px, pz) => ({ x: (px - x - w / 2) * scale, y: (pz - z - h / 2) * scale });
  const points = line.map(([px, pz]) => project(px, pz));
  const lengths = [0];
  points.push(points[0]);
  for (let i = 1; i < points.length; i++) {
    lengths.push(lengths[i-1] + Math.hypot(points[i].x - points[i-1].x, points[i].y - points[i-1].y));
  }
  const length = lengths.at(-1);
  function at(s) {
    const d = ((s % 1 + 1) % 1) * length;
    let a = 0, b = lengths.length - 1;
    while (b > a + 1) {
      const mid = (a + b) >> 1;
      if (lengths[mid] <= d) a = mid;
      else b = mid;
    }
    const t = (d - lengths[a]) / (lengths[b] - lengths[a] || 1);
    return {
      x: points[a].x + (points[b].x - points[a].x) * t,
      y: points[a].y + (points[b].y - points[a].y) * t,
    };
  }
  const metre = schematicLengthM ? length / schematicLengthM : scale;
  // A uniform cubic B-spline for the camera and road tangent. The unfiltered
  // polyline still defines measured distances and the rendered track edges.
  const count = Math.max(12, Math.ceil(length / (4 * metre)));
  const knots = Array.from({ length: count }, (_, i) => at(i / count));
  function centre(s) {
    const u = (s - Math.floor(s)) * count;
    const i = Math.floor(u), t = u - i;
    const a = knots[(i + count - 1) % count], b = knots[i % count];
    const c = knots[(i + 1) % count], d = knots[(i + 2) % count];
    const wa = (1-t)**3 / 6, wb = (4 - 6*t*t + 3*t**3) / 6;
    const wd = t**3 / 6, wc = 1 - wa - wb - wd;
    return {
      x: b.x + wa*(a.x-b.x) + wc*(c.x-b.x) + wd*(d.x-b.x),
      y: b.y + wa*(a.y-b.y) + wc*(c.y-b.y) + wd*(d.y-b.y),
    };
  }
  const heading = (s, span = 5) => travelHeading(centre(s - span * metre / length), centre(s + span * metre / length)) ?? 0;
  function lane(s, offset) {
    const p = centre(s), a = heading(s) * Math.PI / 180;
    return { x: p.x - Math.sin(a) * offset, y: p.y + Math.cos(a) * offset };
  }
  // Find the foot of the perpendicular on the road, not the nearest vertex.
  // Lap progress helps disambiguate crossing or adjacent sections of track.
  function locate(p, hint) {
    let best = Infinity, result;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i], b = points[i + 1];
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = lengths[i + 1] - lengths[i];
      if (!len) continue;
      const t = Math.max(0, Math.min(1, ((p.x-a.x)*dx + (p.y-a.y)*dy) / (len*len)));
      const x = a.x + dx*t, y = a.y + dy*t;
      const s = (lengths[i] + len*t) / length;
      const delta = Math.abs(s - hint - Math.round(s - hint));
      const score = (p.x-x)**2 + (p.y-y)**2 + (delta > .045 ? (30 * metre)**2 : 0);
      if (score >= best) continue;
      best = score;
      result = { s, lateral: ((p.y-y)*dx - (p.x-x)*dy) / len };
    }
    // Refine against the smooth path. Projecting on adjacent straight
    // segments alone makes a laterally offset car jump at each vertex.
    let s = result.s;
    for (let pass = 0; pass < 2; pass++) {
      const q = centre(s), a = heading(s, 2) * Math.PI / 180;
      s += ((p.x-q.x)*Math.cos(a) + (p.y-q.y)*Math.sin(a)) / length;
    }
    const q = centre(s), a = heading(s) * Math.PI / 180;
    return { s, lateral: (p.y-q.y)*Math.cos(a) - (p.x-q.x)*Math.sin(a) };
  }
  const shares = lengths.map((l) => l / length);
  const n = line.length;
  const hasHeights = Array.isArray(heights) && heights.length === n && heights.every(Number.isFinite);
  // Metres up at lap share s, along the same arc as `at`.
  function elevation(s) {
    if (!hasHeights) return 0;
    const d = ((s % 1 + 1) % 1) * length;
    let a = 0, b = lengths.length - 1;
    while (b > a + 1) {
      const mid = (a + b) >> 1;
      if (lengths[mid] <= d) a = mid;
      else b = mid;
    }
    const t = (d - lengths[a]) / (lengths[b] - lengths[a] || 1);
    return heights[a % n] + (heights[b % n] - heights[a % n]) * t;
  }
  // Rise per metre at lap share s, over a few metres either way.
  const grade = (s, spanM = 4) => {
    if (!hasHeights) return 0;
    const ds = spanM * metre / length;
    return (elevation(s + ds) - elevation(s - ds)) / (2 * spanM);
  };
  return { at, centre, heading, project, lane, locate, length, metre, points, shares, elevation, grade, portrait: h > w };
}

export function roadCentre(road) {
  return road.left.map(([x, z], i) => [(x + road.right[i][0]) / 2, (z + road.right[i][1]) / 2]);
}

export function driverSample(driver, circuit, hasWorld) {
  const s = driver.spline ?? 0;
  if (hasWorld && Number.isFinite(driver.pos?.x) && Number.isFinite(driver.pos?.z)) {
    const p = circuit.project(driver.pos.x, driver.pos.z);
    return { ...p, ...circuit.locate(p, s), world: true };
  }
  return { s, world: false, lateral: 0 };
}

// The camera follows the road, independently of single steering inputs.
// Blend towards the vehicle outside the normal track width (pit lane, runoff).
export function chaseView(pose, circuit) {
  const centre = circuit.centre(pose.s);
  const distance = Math.hypot(pose.x - centre.x, pose.y - centre.y) / circuit.metre;
  const mix = Math.max(0, Math.min(1, (distance - 8) / 6));
  const angle = circuit.heading(pose.s, 12);
  return {
    x: centre.x + (pose.x - centre.x) * mix,
    y: centre.y + (pose.y - centre.y) * mix,
    angle: angle + mix * (headingTo(angle, pose.angle) - angle),
  };
}

function hermite(a, b, m0, m1, t) {
  const w = t * (1 - t);
  return a + (b-a)*t*t*(3-2*t) + w*((1-t)*m0 - t*m1);
}

// Use one derivative per knot, limiting the slope to keep braking cars from
// rolling past a stop. A trailing estimate works without seeing a future board.
function velocity(a, b, c, key) {
  const delta = (c[key] - b[key]) / (c.time - b.time);
  if (!a || !delta) return delta;
  const last = (b[key] - a[key]) / (b.time - a.time);
  if (last * delta <= 0) return 0;
  const accel = (delta - last) * (c.time - b.time) / (c.time - a.time);
  return Math.sign(delta) * Math.min(Math.abs(delta + accel), 1.5 * Math.abs(delta));
}

export function updateMotion(prev, sample, time, circuit) {
  const last = prev?.at(-1);
  let s = sample.s;
  // Repeated or out of order (a reconnect, a server switch): nothing new.
  if (last && time <= last.time) return prev;
  if (last && last.world === sample.world && time > last.time && time - last.time < PLAYOUT_AWAY_MS) {
    s += Math.round(last.s - s);
    const distance = sample.world ? Math.hypot(last.x - sample.x, last.y - sample.y) : Math.abs(last.s - s) * circuit.length;
    if (distance < 18 && Math.abs(last.s - s) < .05) {
      if (!distance && last.lateral === sample.lateral) return prev;
      const moving = sample.world && distance > .4 * circuit.metre;
      const slip = moving && sample.lateral != null && last.lateral != null
        ? Math.atan2(sample.lateral - last.lateral, (s - last.s) * circuit.length) * 180 / Math.PI
        : last.slip;
      const angle = moving ? headingTo(last.angle, travelHeading(last, sample) ?? last.angle) : last.angle;
      return [...prev.slice(1 - KNOTS), { ...sample, time, s, angle, slip: headingTo(last.slip, slip) }];
    }
  }
  // Driver joined, changed source, teleported or came back after a long gap.
  return [{ ...sample, time, s: sample.s, angle: circuit.heading(sample.s), slip: 0 }];
}

export function interpolate(path, time, circuit) {
  let i = 0, end = path.length - 1;
  while (end - i > 1) {
    const mid = (i + end) >> 1;
    if (path[mid].time <= time) i = mid;
    else end = mid;
  }
  const a = path[i], b = path[end];
  const dt = b.time - a.time;
  const t = dt ? Math.max(0, Math.min(1, (time - a.time) / dt)) : 0;
  function value(key) {
    if (!dt || !t) return a[key];
    if (t === 1) return b[key];
    const before = path[i-1], after = path[end+1];
    const slope = (b[key] - a[key]) / dt;
    if (!slope) return a[key];
    const m0 = before ? velocity(path[i-2], before, a, key) : slope;
    const m1 = velocity(before, a, b, key);
    return hermite(a[key], b[key], dt * slope * Math.max(0, Math.min(1.5, m0/slope)), dt*m1, t);
  }
  const s = value("s");
  const lateral = value("lateral") ?? 0;
  if (!b.world) return { ...circuit.lane(s, lateral), lateral, s, angle: circuit.heading(s) };
  if (a.lateral == null || b.lateral == null || Math.max(Math.abs(a.lateral), Math.abs(b.lateral)) >= 10 * circuit.metre) {
    return { x: value("x"), y: value("y"), angle: value("angle"), s };
  }
  // Follow the bend rather than taking a chord through the infield. Residuals
  // retain the exact measured X/Z endpoints on the smoothed centreline.
  const p = circuit.lane(s, lateral);
  const u = circuit.lane(a.s, a.lateral), v = circuit.lane(b.s, b.lateral);
  return {
    x: p.x + (a.x - u.x) * (1-t) + (b.x - v.x) * t,
    y: p.y + (a.y - u.y) * (1-t) + (b.y - v.y) * t,
    s, lateral, angle: circuit.heading(s) + value("slip"),
  };
}
