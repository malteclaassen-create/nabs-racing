import { makeCircuit } from "./liveCircuit.mjs";

// ---------------------------------------------------------------------------
// The arithmetic behind the 3D race of Road to F1 (roadScene3d.js): the circuit
// in metres, how fast a car gets round it, and where everybody is at a moment.
// No three.js in here. The result is known before a clip starts; this only works
// out how it came about, like roadRace.mjs does for the flat film.
// ---------------------------------------------------------------------------

export const LAP_M = 4600;
export const HALF_ROAD = 7;
export const CLIP_S = [15, 13]; // the start, and the last kilometre
const STEP_M = 4;
const DT = 1 / 60;
const BEFORE_S = 14; // how much of the past the table knows, for the cars behind
const SLOT_M = 8;
const GAP_S = 0.3; // between one place and the next, once they are strung out
const TOP = 86;
const SLOWEST = 25;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const ease = (x) => ((x = clamp(x, 0, 1)), x * x * (3 - 2 * x));
export const part = (x, a, b) => ease((x - a) / (b - a));

// `path` is the drawing of a circuit ("M1,2 L3,4 ...").
export function makeTrack(path) {
  const line = [...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const c = makeCircuit(line, LAP_M);
  const n = Math.round(LAP_M / STEP_M);
  const raw = Array.from({ length: n }, (_, i) => {
    const p = c.centre(i / n);
    return [p.x / c.metre, p.y / c.metre];
  });
  const wrap = (i) => ((i % n) + n) % n;
  // The drawings are coarse: rounded off, or every point of them is a kink.
  let pts = raw;
  for (let k = 0; k < 6; k++) pts = pts.map(([x, z], i) => {
    const a = pts[wrap(i - 1)], b = pts[wrap(i + 1)];
    return [(a[0] + 2 * x + b[0]) / 4, (a[1] + 2 * z + b[1]) / 4];
  });
  const dir = pts.map((_, i) => {
    const a = pts[wrap(i - 1)], b = pts[wrap(i + 1)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  });
  // How much the road turns, per metre; positive is to the right.
  const bend = dir.map((_, i) => {
    const a = dir[wrap(i - 3)], b = dir[wrap(i + 3)];
    return Math.asin(clamp(a[0] * b[1] - a[1] * b[0], -1, 1)) / (6 * STEP_M);
  });
  // As fast as the corners allow, braking in time for each of them.
  const speed = bend.map((k) => clamp(Math.sqrt(36 / Math.max(1e-5, Math.abs(k))), SLOWEST, TOP));
  for (let i = 2 * n; i-- > 0; ) speed[wrap(i)] = Math.min(speed[wrap(i)], Math.sqrt(speed[wrap(i + 1)] ** 2 + 2 * 34 * STEP_M));
  const mix = (list, d) => {
    const u = d / STEP_M, i = Math.floor(u), f = u - i;
    return list[wrap(i)] * (1 - f) + list[wrap(i + 1)] * f;
  };
  const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
  const dx = dir.map((p) => p[0]), dz = dir.map((p) => p[1]);
  return {
    n, pts, dir, bend, step: STEP_M,
    speedAt: (d) => mix(speed, d),
    bendAt: (d) => mix(bend, d),
    // `side`: metres to the right of the middle.
    at(d, side = 0) {
      const x = mix(dx, d), z = mix(dz, d), l = Math.hypot(x, z) || 1;
      return { x: mix(xs, d) - (z / l) * side, z: mix(zs, d) + (x / l) * side, dx: x / l, dz: z / l };
    },
  };
}

// The leader's way round: metres at every moment. From a standstill at 0, or
// flying, and then `from` is where it is when the clip begins.
export function leaderRun(track, { from = 0, flying = false, seconds }) {
  const d = [];
  if (flying) {
    // Back from the start of the clip, so that the cars behind have a past too.
    let x = from;
    const past = [];
    for (let t = 0; t < BEFORE_S; t += DT) past.push((x -= track.speedAt(x) * DT));
    d.push(...past.reverse());
  } else for (let t = 0; t < BEFORE_S; t += DT) d.push(0);
  const zero = d.length;
  let x = from, v = flying ? track.speedAt(from) : 0;
  for (let t = 0; t <= seconds + 2; t += DT) {
    d.push(x);
    v = Math.min(track.speedAt(x), v + (v < 30 ? 17 : 11) * DT);
    x += v * DT;
  }
  return (t) => {
    const u = clamp(t / DT + zero, 0, d.length - 1.001), i = Math.floor(u);
    return d[i] + (d[i + 1] - d[i]) * (u - i);
  };
}

const dice = (i, k) => {
  const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

// One half of a race. `cars` are in grid order, as in the flat film (`mid`, and
// `end` and `out` once they are known). `launch`: places won at the start,
// `late`: seconds the driver was slower off the line than the others.
export function makeClip(track, cars, { half, launch = 0, late = 0 }) {
  const seconds = CLIP_S[half];
  const me = cars.findIndex((c) => c.me);
  const first = cars.map((_, i) => i);
  first.splice(clamp(me - launch, 0, cars.length - 1), 0, first.splice(me, 1)[0]);
  const target = cars.map((c, i) => (half ? c.end : c.mid) ?? i + 1);
  const gone = cars.map((c, i) => (half && c.out ? seconds * (0.4 + dice(i, 4) * 0.25) : Infinity));
  const placeOf = (i, t) => {
    const x = t / seconds, late1 = dice(i, 1) * 0.2;
    if (half) return cars[i].mid + ((cars[i].out ? cars[i].mid : target[i]) - cars[i].mid) * part(x, 0.04 + late1 * 0.5, 0.74 + late1 * 0.5);
    const one = i + 1 + (first.indexOf(i) - i) * part(x, 0.12, 0.3);
    return one + (target[i] - one) * part(x, 0.26 + late1 * 0.5, 0.85 + late1 * 0.5);
  };
  let run;
  let line = Infinity; // where the flag falls, in the leader's metres
  if (half) {
    // Back from the line, so that your own car crosses it just before the end.
    const mine = cars[me].out ? cars[me].mid : target[me];
    const cross = seconds - 2 - (mine - 1) * GAP_S;
    let from = LAP_M - 650, step = 650;
    for (let k = 0; k < 11; k++) from += (step /= 2) * (leaderRun(track, { from, flying: true, seconds })(cross) > LAP_M ? -1 : 1);
    run = leaderRun(track, { from, flying: true, seconds });
    line = LAP_M;
  } else run = leaderRun(track, { seconds });

  const base = (i, t) => {
    const string = run(t - (placeOf(i, t) - 1) * GAP_S);
    if (half) return string;
    const own = i === me ? late * (1 - part(t, 2, 6)) : dice(i, 7) * 0.12;
    const grid = run(t - own) - SLOT_M * i - 5;
    // The first metres in the order of the grid, then nose to tail.
    return grid + (string - grid) * part(t, 2.2, 8.5);
  };
  return {
    seconds, half, me, line,
    slot: (i) => (i % 2 ? 3 : -3),
    // Everybody at `t`: metres along the road, place, and whether it is over.
    at(t) {
      return cars.map((_, i) => {
        const stopped = t >= gone[i];
        const since = stopped ? t - gone[i] : 0;
        // Rolls out beside the track, over about three seconds.
        const d = stopped ? base(i, gone[i]) + 45 * (1 - Math.exp(-since * 1.1)) : base(i, t);
        return { d, place: stopped ? 100 + i : placeOf(i, t), stopped, since };
      });
    },
  };
}

// Where across the road each car wants to be: on the inside of the corner, and
// next to a car that is alongside, never in it.
export function sidesOf(track, now, clip, t) {
  return now.map((a, i) => {
    if (a.stopped) return 11;
    let side = 0, near = 0;
    now.forEach((b, k) => {
      if (k === i || b.stopped) return;
      const w = 1 - Math.max(0, Math.abs(a.d - b.d) - 5) / 6;
      if (w <= 0) return;
      side += (i < k ? -1 : 1) * 2.4 * Math.min(1, w * 1.6);
      near = Math.max(near, Math.min(1, w));
    });
    const inside = clamp(track.bendAt(a.d + 12) * 260, -3.6, 3.6);
    const want = clamp(side + inside * (1 - near * 0.6), -5.4, 5.4);
    if (clip.half) return want;
    const f = part(t, 1.6, 5);
    return clip.slot(i) * (1 - f) + want * f;
  });
}
