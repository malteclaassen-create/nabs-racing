// ---------------------------------------------------------------------------
// The two games of skill on /games, without a database: Lights Out (reaction
// time) and Draw the Track (a circuit from memory).
// ---------------------------------------------------------------------------

// --- Lights Out -----------------------------------------------------------------

// Five lights, one a second, then a wait nobody can count along with.
export const LIGHTS_MS = 5000;
export const HOLD_MS = [600, 3200];
// Quicker than this is a guess, not a reaction. World Athletics draws the same
// line for its sprinters.
export const JUMP_MS = 100;

// The quickest valid start of the day, or null.
export function bestStart(attempts) {
  const times = attempts.map((a) => a.ms).filter((ms) => ms != null);
  return times.length ? Math.min(...times) : null;
}

const START_POINTS = [[200, 10], [220, 8], [240, 6], [260, 5], [280, 4], [310, 3], [350, 2]];
export function startPoints(ms) {
  if (ms == null) return 0;
  return START_POINTS.find(([under]) => ms < under)?.[1] ?? 1;
}

// --- Draw the Track ---------------------------------------------------------------

const DRAW_POINTS = [[85, 10], [75, 8], [65, 6], [55, 5], [45, 4], [35, 3], [25, 2]];
export function drawPoints(pct) {
  return DRAW_POINTS.find(([from]) => pct >= from)?.[1] ?? 1;
}

const N = 256; // points a lap is compared by
const NEAR = 20; // how far along the lap a corner may have slipped
const STRICT = 2.2; // how quickly being off costs percent
const SIZE_OFF = 1.15; // drawn this much too big or too small still counts as the right size

export function pathPoints(path) {
  return [...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
}

// A drawing as it was sent in, or null when it is not one.
export function cleanDrawing(raw) {
  if (!Array.isArray(raw) || raw.length < 8 || raw.length > 1000) return null;
  const pts = [];
  for (const p of raw) {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;
    if (Math.abs(p[0]) > 10_000 || Math.abs(p[1]) > 10_000) return null;
    pts.push([p[0], p[1]]);
  }
  const span = (i) => Math.max(...pts.map((p) => p[i])) - Math.min(...pts.map((p) => p[i]));
  return Math.max(span(0), span(1)) > 0 ? pts : null;
}

// N points at equal distances along the closed line.
function resample(pts) {
  const loop = [...pts, pts[0]];
  const lens = loop.slice(1).map((p, i) => Math.hypot(p[0] - loop[i][0], p[1] - loop[i][1]));
  const step = lens.reduce((a, b) => a + b, 0) / N;
  const out = [];
  let i = 0;
  let before = 0;
  for (let k = 0; k < N; k++) {
    const at = k * step;
    while (i < lens.length - 1 && before + lens[i] < at) before += lens[i++];
    const t = lens[i] ? Math.min(1, (at - before) / lens[i]) : 0;
    out.push([loop[i][0] + (loop[i + 1][0] - loop[i][0]) * t, loop[i][1] + (loop[i + 1][1] - loop[i][1]) * t]);
  }
  return out;
}

// Around its own middle, at a mean size of 1.
function centred(pts) {
  const mid = [0, 1].map((i) => pts.reduce((a, p) => a + p[i], 0) / pts.length);
  const size = Math.sqrt(pts.reduce((a, p) => a + (p[0] - mid[0]) ** 2 + (p[1] - mid[1]) ** 2, 0) / pts.length);
  return { mid, size, pts: pts.map((p) => [(p[0] - mid[0]) / size, (p[1] - mid[1]) / size]) };
}

// Tries every start and both ways round: which turn lays `a` on `b` best.
function bestFit(a, b) {
  let best = null;
  for (const line of [a, [...a].reverse()]) {
    for (let shift = 0; shift < N; shift++) {
      let re = 0;
      let im = 0;
      for (let i = 0; i < N; i++) {
        const p = line[i];
        const q = b[(i + shift) % N];
        re += p[0] * q[0] + p[1] * q[1];
        im += p[0] * q[1] - p[1] * q[0];
      }
      const fit = Math.hypot(re, im);
      if (!best || fit > best.fit) best = { fit, re, im, line, shift, reversed: line !== a };
    }
  }
  return best;
}

// Where on `outline` the lap `lap` begins (a share of the outline's length) and
// whether it runs the other way. `match` is 1 for the same shape.
export function fitLap(lap, outline) {
  const { fit, shift, reversed } = bestFit(centred(resample(lap)).pts, centred(resample(outline)).pts);
  // Reversed, the lap's first point is the last of the line that was laid.
  return { match: fit / N, start: ((shift + (reversed ? N - 1 : 0)) % N) / N, reversed };
}

// How far the points of `a` are from the same stretch of `b`, on average.
function apart(a, b) {
  let sum = 0;
  for (let i = 0; i < N; i++) {
    let best = Infinity;
    for (let k = -NEAR; k <= NEAR; k++) {
      const q = b[(i + k + N) % N];
      best = Math.min(best, (a[i][0] - q[0]) ** 2 + (a[i][1] - q[1]) ** 2);
    }
    sum += Math.sqrt(best);
  }
  return sum / N;
}

// Lays a drawing over the circuit and says how well it fits: { pct, points },
// the points in the circuit's own coordinates. `from` is where the start line
// was on the pad: it stays on the start line, so the result shows the drawing
// where it was drawn. It is not turned, the line and its arrow were there to go
// by. Which way round it was drawn is forgiven.
//
// `from.k` is the pad's scale. The pad has a frame of the circuit's real size,
// so the drawing comes back at the size it was drawn, and only a little too big
// or too small is evened out for the percent. Without it any size will do.
export function scoreDrawing(drawing, outline, from) {
  const [sx, sy] = outline[0];
  const lap = resample(outline);
  const track = lap.map(([x, y]) => [x - sx, y - sy]);
  const own = resample(drawing).map(([x, y]) => [x - from.x, y - from.y]);
  let best = null;
  for (const line of [own, [...own].reverse()]) {
    for (let shift = 0; shift < N; shift++) {
      let fit = 0;
      for (let i = 0; i < N; i++) {
        const q = track[(i + shift) % N];
        fit += line[i][0] * q[0] + line[i][1] * q[1];
      }
      if (!best || fit > best.fit) best = { fit, line, shift };
    }
  }
  // The size that fits best; never less than a dot or turned inside out.
  const spread = own.reduce((a, p) => a + p[0] ** 2 + p[1] ** 2, 0) || 1;
  const { size } = centred(lap);
  const k = Math.max(best.fit / spread, (0.2 * size) / Math.sqrt(spread / N));
  const drawn = from.k ? 1 / from.k : k;
  const even = Math.min(Math.max(k, drawn / SIZE_OFF), drawn * SIZE_OFF);
  const laid = best.line.map(([x, y]) => [x * even, y * even]);
  const same = laid.map((_, i) => track[(i + best.shift) % N]);
  const off = Math.max(apart(laid, same), apart(same, laid)) / size;
  const r = (n) => Math.round(n * 10) / 10;
  return {
    pct: Math.round(100 * Math.exp(-STRICT * off)),
    points: best.line.map(([x, y]) => [r(x * drawn + sx), r(y * drawn + sy)]),
  };
}

// --- the start line --------------------------------------------------------------------

// Where the lap begins and which way it goes: { x, y, dx, dy }, the direction
// taken over the first stretch. `out` is the side away from the circuit's
// middle, 1 for the right hand of a driver on the screen, -1 for the left.
export function startMark(path) {
  const pts = resample(pathPoints(path));
  const [x, y] = pts[0];
  const [ax, ay] = pts[Math.round(N * 0.015)];
  const len = Math.hypot(ax - x, ay - y) || 1;
  const [dx, dy] = [(ax - x) / len, (ay - y) / len];
  const mid = [0, 1].map((i) => pts.reduce((a, p) => a + p[i], 0) / N);
  return { x, y, dx, dy, out: (x - mid[0]) * -dy + (y - mid[1]) * dx >= 0 ? 1 : -1 };
}

// --- the pad ---------------------------------------------------------------------------

// The square pad (0 to 1000) with the circuit in its middle: its scale `k`,
// where the lap begins, and the frame the circuit just fits into. `view` and
// `outer` are the pad and the frame again in the circuit's own coordinates.
const PAD = 1000;
export function padOf({ path }) {
  const pts = pathPoints(path);
  const [x0, y0] = [0, 1].map((i) => Math.min(...pts.map((p) => p[i])));
  const [x1, y1] = [0, 1].map((i) => Math.max(...pts.map((p) => p[i])));
  const [w, h] = [x1 - x0, y1 - y0];
  const k = (PAD * 0.74) / Math.max(w, h);
  const at = (v, from, size) => Math.round(PAD / 2 + (v - from - size / 2) * k);
  const s = startMark(path);
  const r = (n) => Math.round(n * 100) / 100;
  return {
    k,
    start: { ...s, x: at(s.x, x0, w), y: at(s.y, y0, h) },
    frame: [at(x0, x0, w), at(y0, y0, h), Math.round(w * k), Math.round(h * k)],
    view: [x0 + w / 2 - PAD / 2 / k, y0 + h / 2 - PAD / 2 / k, PAD / k, PAD / k].map(r),
    outer: [x0, y0, w, h].map(r),
  };
}
