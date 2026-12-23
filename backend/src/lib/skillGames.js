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
const STRICT = 3.2; // how quickly being off costs percent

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
// the points in the circuit's own coordinates. Size, place, which way up, where
// it starts and which way round do not matter. A mirror image does.
export function scoreDrawing(drawing, outline) {
  const track = centred(resample(outline));
  const own = centred(resample(drawing));
  let best = null;
  for (const line of [own.pts, [...own.pts].reverse()]) {
    for (let shift = 0; shift < N; shift++) {
      let re = 0;
      let im = 0;
      for (let i = 0; i < N; i++) {
        const a = line[i];
        const b = track.pts[(i + shift) % N];
        re += a[0] * b[0] + a[1] * b[1];
        im += a[0] * b[1] - a[1] * b[0];
      }
      const fit = Math.hypot(re, im);
      if (!best || fit > best.fit) best = { fit, re, im, line, shift };
    }
  }
  const cos = best.fit ? best.re / best.fit : 1;
  const sin = best.fit ? best.im / best.fit : 0;
  const laid = best.line.map(([x, y]) => [x * cos - y * sin, x * sin + y * cos]);
  const same = laid.map((_, i) => track.pts[(i + best.shift) % N]);
  const off = Math.max(apart(laid, same), apart(same, laid));
  const r = (n) => Math.round(n * 10) / 10;
  return {
    pct: Math.round(100 * Math.exp(-STRICT * off)),
    points: laid.map(([x, y]) => [r(x * track.size + track.mid[0]), r(y * track.size + track.mid[1])]),
  };
}
