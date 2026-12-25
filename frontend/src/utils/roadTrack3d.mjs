import { makeCircuit } from "./liveCircuit.mjs";

// ---------------------------------------------------------------------------
// The driving behind the 3D race of Road to F1 (roadScene3d.js): the circuit in
// metres and a small simulation of the field on it. No three.js in here.
//
// The result is known before the picture starts. The cars are driven: they
// accelerate, brake for corners, pull out and pass, and are solid. Who has to be
// ahead at the end only has a little more in hand until it is. A clip is worked
// out in one go and played back, so it looks the same on every device.
// ---------------------------------------------------------------------------

export const LAP_M = 4600;
export const HALF_ROAD = 7;
const STEP_M = 4;
const DT = 1 / 30;
const SLOT_M = 8;
const TOP = 88; // m/s, 317 km/h
const SLOWEST = 23;
const BRAKE = 38;
const SIDE = 2.8; // between the middles of two cars side by side

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// `path` is the drawing of a circuit ("M1,2 L3,4 ...").
export function makeTrack(path, wet = false) {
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
  for (let k = 0; k < 14; k++) pts = pts.map(([x, z], i) => {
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
  const speed = bend.map((k) => clamp(Math.sqrt((wet ? 24 : 36) / Math.max(1e-5, Math.abs(k))), SLOWEST, wet ? TOP - 6 : TOP));
  for (let i = 2 * n; i-- > 0; ) speed[wrap(i)] = Math.min(speed[wrap(i)], Math.sqrt(speed[wrap(i + 1)] ** 2 + 2 * (wet ? 24 : 32) * STEP_M));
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

const SHELL = { long: 5.75 / 2, wide: 2.12 / 2 }; // the car itself is 5.6 by 2 metres
// Whether two cars, as they stand on the road, are in each other.
export function touching(p, q, { long, wide } = SHELL) {
  const x = q.x - p.x, z = q.z - p.z;
  if (x * x + z * z > 4 * (long * long + wide * wide)) return false;
  const c = Math.abs(p.dx * q.dx + p.dz * q.dz), s = Math.abs(p.dx * q.dz - p.dz * q.dx);
  const reach = [long + long * c + wide * s, wide + long * s + wide * c];
  return [p, q].every((o) => Math.abs(x * o.dx + z * o.dz) < reach[0] && Math.abs(z * o.dx - x * o.dz) < reach[1]);
}

const dice = (i, k) => {
  const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

// How hard a car pulls at that speed: 100 km/h in under three seconds, and the
// last hundred takes longest.
const pull = (v) => 13.5 * (1 - (v / 102) ** 1.7);

// One take. `order`: the cars from the front to the back as it begins, `goal`:
// the same for the end. `front`: where the first one is. `until(field, t)` says
// when it is over.
function drive(track, { count, order, goal, standing, front, until, gone, late = () => 0, take = 0 }) {
  const rank = [];
  goal.forEach((i, k) => (rank[i] = k));
  const field = Array.from({ length: count }, () => null);
  const free = (i, at) => field.every((b, k) => k === i || !b || !touching(at, b.at));
  let d = front;
  order.forEach((i, k) => {
    const side = standing ? slotOf(k) : (k % 2 ? 1 : -1) * 1.5;
    if (k) {
      // Those who will pass each other are close, the others keep their distance.
      const close = rank[i] < rank[order[k - 1]];
      d -= standing ? SLOT_M : Math.max(9, track.speedAt(d) * (close ? 0.2 : 0.38 + dice(i, take) * 0.16));
    }
    let at = track.at(d, side);
    while (!free(i, at)) at = track.at((d -= 0.5), side);
    field[i] = { d, side, at, v: standing ? 0 : track.speedAt(d) * 0.97, drift: 0, stopped: false, since: 0 };
  });
  const frames = [];
  const keep = () => frames.push(field.map(({ d: m, side, v, stopped, since }) => ({ d: m, side, v, stopped, since })));
  keep();
  for (let t = 0; t < 30 && !until(field, t); t += DT) {
    const line = [...field.keys()].sort((a, b) => field[b].d - field[a].d);
    line.forEach((i, at) => {
      const a = field[i];
      if (t >= (gone?.[i] ?? Infinity)) {
        a.stopped = true;
        a.since += DT;
      }
      // Who is in front of me that should not be, and who should be is behind?
      let chase = null, eased = false, limit = Infinity, side = 0, dodge = null;
      // The inside of a corner is shorter than the middle of the road, where the
      // metres are counted, so cars need more of them there.
      const near = 8 / clamp(1 - Math.abs(track.bendAt(a.d + 6)) * 4, 0.6, 1);
      line.forEach((k, pos) => {
        const b = field[k];
        if (k === i) return;
        const gap = b.d - a.d;
        if (b.stopped) {
          // Rolling out beside the road: round it, on the other side.
          if (!a.stopped && gap > -7 && gap < 70 && b.side < 9) dodge = Math.min(dodge ?? 0, b.side - SIDE - 0.6);
          if (gap > 0 && gap < 40 && Math.abs(b.side - a.side) < SIDE - 0.1) limit = Math.min(limit, b.v + (gap - 8) * 1.2);
          return;
        }
        if (pos < at && rank[k] > rank[i] && gap < 90) chase = b;
        if (pos > at && rank[k] < rank[i] && gap > -45) {
          eased = true;
          // Leaves the door open on the other side.
          if (gap > -16) side = b.side > a.side ? -2 : 2;
        }
        // Behind somebody there is only as much room as there is.
        if (gap > 0 && gap < 60 && Math.abs(b.side - a.side) < SIDE - 0.1) {
          // The faster, the longer: whoever brakes later at the same place comes
          // closer in metres.
          const air = Math.max(near, 3 + a.v * 0.24);
          limit = Math.min(limit, b.v + (gap - air) * (gap < near ? 1.6 : 0.45));
        }
      });
      const more = chase ? 1.085 : eased ? 0.94 : 1;
      const legal = track.speedAt(a.d + a.v * DT) * more;
      const wish = a.stopped ? 0 : Math.max(0, Math.min(legal, limit));
      const held = standing && t < late(i);
      const v = held ? 0 : wish > a.v ? Math.min(wish, a.v + pull(a.v) * (chase ? 1.12 : 1) * DT) : Math.max(wish, a.v - (a.stopped ? (a.side < 9 ? 7 : 22) : BRAKE) * DT);

      const inside = clamp(track.bendAt(a.d + 14) * 240, -3.4, 3.4);
      let want = clamp(inside + side, -5.4, 5.4);
      if (chase && chase.d - a.d < 26) {
        // Past on the side with more room.
        const left = chase.side - SIDE - 0.3, right = chase.side + SIDE + 0.3;
        want = right > 5.5 ? left : left < -5.5 ? right : Math.abs(a.side - left) < Math.abs(a.side - right) ? left : right;
      }
      if (standing && t < 5) {
        const f = clamp((t - 1.8) / 3, 0, 1);
        want = a.side * (1 - f) + want * f;
      }
      if (dodge != null) want = Math.max(-5.6, dodge);
      if (a.stopped) want = 11.5;
      // Eased in and out, and never quicker sideways than the car can turn.
      const most = a.stopped ? Math.min(5, v * 0.2) : Math.min(3.4, v * 0.07);
      a.drift += clamp(clamp((want - a.side) * 1.5, -most, most) - a.drift, -9 * DT, 9 * DT);
      let next = a.side + a.drift * DT;
      field.forEach((b, k) => {
        if (k === i || Math.abs(a.d - b.d) > near + 0.5 + Math.max(0, a.d > b.d ? b.v - a.v : a.v - b.v) * 0.35) return;
        if (b.side > a.side) next = Math.min(next, Math.max(a.side, b.side - SIDE));
        else next = Math.max(next, Math.min(a.side, b.side + SIDE));
      });
      // The last word: a move that would end in another car is made shorter.
      const go = v * DT;
      const tries = [[1, next], [1, a.side], [0.9, a.side], [0.75, a.side], [0.5, a.side], [0.25, a.side], [0.9, a.side - 0.12], [0.9, a.side + 0.12], [0, a.side]];
      for (const [f, s] of tries) {
        const p = track.at(a.d + go * f, s);
        if (f && !free(i, p)) continue;
        if (s === a.side) a.drift = 0;
        Object.assign(a, { d: a.d + go * f, side: f ? s : a.side, at: f ? p : a.at, v: f === 1 ? v : v * Math.max(f, 0.6) });
        break;
      }
    });
    keep();
  }
  return frames;
}

export const slotOf = (k) => (k % 2 ? 3 : -3);
const running = (frame) => frame.map((_, i) => i).filter((i) => !frame[i].stopped).sort((a, b) => frame[b].d - frame[a].d);

function clipOf(frames, extra) {
  const last = frames.length - 1;
  return {
    ...extra,
    seconds: last * DT,
    at(t) {
      const u = clamp(t / DT, 0, last), i = Math.min(last - 1, Math.floor(u)), f = u - i;
      const a = frames[i], b = frames[i + 1];
      const now = a.map((p, k) => {
        const q = b[k], mix = (key) => p[key] + (q[key] - p[key]) * f;
        return { d: mix("d"), side: mix("side"), v: mix("v"), slide: (q.side - p.side) / DT, stopped: q.stopped, since: q.since };
      });
      running(now).forEach((k, at) => (now[k].place = at + 1));
      now.forEach((c, k) => (c.place ??= 100 + k));
      return now;
    },
  };
}

// Passing takes road, and not every change of places fits into a few seconds.
// So if a take does not end as it has to, the next one begins closer to the end:
// between two clips time goes by. Your own place counts most.
const CLOSER = [0, 0.3, 0.55, 0.75, 0.9, 1];
function best(track, me, goal, options) {
  let kept = null, least = Infinity;
  for (let take = 0; take < CLOSER.length && least > 3; take++) {
    const w = CLOSER[take];
    const worth = (i) => options.order.indexOf(i) * (1 - w) + goal.indexOf(i) * w;
    const order = [...options.order].sort((a, b) => worth(a) - worth(b));
    const frames = drive(track, { ...options, order, goal, take });
    const end = running(frames.at(-1));
    const wanted = goal.filter((i) => !frames.at(-1)[i].stopped);
    const wrong = end.reduce((n, i, k) => n + Math.abs(wanted.indexOf(i) - k) * (i === me ? 12 : 1), 0);
    if (wrong < least) [kept, least] = [frames, wrong];
  }
  return kept;
}

// So many seconds of driving before that point.
function backFrom(track, d, seconds) {
  for (let t = 0; t < seconds; t += DT) d -= track.speedAt(d) * DT;
  return d;
}

// Eased from one value to the next: [[time, value], ...].
function curve(points, t) {
  if (t <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [t0, a] = points[i - 1], [t1, b] = points[i];
    if (t <= t1) {
      const u = (t - t0) / (t1 - t0);
      return a + (b - a) * u * u * (3 - 2 * u);
    }
  }
  return points.at(-1)[1];
}

// A fight for one corner, seconds from its middle: metres to the car it is
// about (`gap`, of the one who attacks), and where across the road both are, the
// inside of the corner being positive.
const DUELS = {
  past: { gap: [[-4.6, -11], [-2.6, -7.6], [-0.7, 0.5], [1.2, 7.4], [3, 11]], by: [[-4.2, 0], [-2.9, 3.6], [1.3, 3.4], [3, 0.5]], on: [[-3.4, 0.4], [-2.2, -0.9], [1.5, -0.9], [3, 0]] },
  wide: { gap: [[-4.6, -11], [-2.6, -7.6], [-1, 1], [0.1, 9.5], [0.6, 9.5], [3.8, -7.5], [4.6, -9]], by: [[-4.2, 0], [-2.9, 3.6], [0, 3.4], [1.3, -5.4], [4.6, -5]], on: [[-3.4, 0.4], [-2.2, -0.9], [0.3, -0.9], [1.4, 2.6], [3.4, 2.4], [4.6, 0.5]] },
  cover: { gap: [[-4.6, -12], [-2.4, -8.4], [-1, -8.6], [0.6, -9.5], [3, -12]], by: [[-4, 0], [-3, 3], [-2, 3], [-1, -2.6], [0.6, -2.2], [2.4, 0]], on: [[-3.6, 0], [-2.5, 3], [0.4, 3], [2.4, 0.4]] },
};
const BEFORE = 4.6, AFTER = 3.9;

// The corner for it: hard on the brakes after a fast piece, away from the line.
function cornerOf(track) {
  let best = LAP_M / 2, most = -Infinity;
  for (let d = 600; d < LAP_M - 300; d += STEP_M) {
    const v = track.speedAt(d);
    if (v > track.speedAt(d - 12) || v > track.speedAt(d + 12)) continue;
    let straight = 0;
    for (let x = 60; x < 220; x += 20) straight = Math.max(straight, Math.abs(track.bendAt(d - x)));
    const worth = track.speedAt(d - 170) - v - straight * 900;
    if (worth > most) [best, most] = [d, worth];
  }
  return best;
}

// `order`: the field, with the two next to each other. `shape`: one of DUELS.
function duelFrames(track, order, { by, on }, shape) {
  const corner = cornerOf(track);
  const inside = Math.sign(track.bendAt(corner)) || 1;
  // One car alone through that corner, from long before to long after; the
  // others drive the same, so many seconds earlier or later.
  const from = -45, line = [];
  let d = backFrom(track, corner, -from), v = track.speedAt(d);
  for (let t = from; t < 45; t += DT) {
    line.push(d);
    v = Math.max(Math.min(track.speedAt(d + v * DT), v + pull(v) * DT), v - BRAKE * DT);
    d += v * DT;
  }
  const passes = line.findIndex((x) => x >= corner) * DT + from;
  const alone = (t) => {
    const u = clamp((t + passes - from) / DT, 0, line.length - 2), k = Math.floor(u);
    return line[k] + (line[k + 1] - line[k]) * (u - k);
  };
  const first = Math.min(order.indexOf(by), order.indexOf(on));
  const rest = order.filter((i) => i !== by && i !== on);
  const put = (t) => {
    const out = [];
    rest.forEach((i, k) => {
      const at = alone(t + (k < first ? (first - k) * 1.1 + 0.4 : -(k - first + 1) * 1.1 - 0.5));
      out[i] = { d: at, side: clamp(track.bendAt(at + 14) * 240, -3, 3) };
    });
    const lead = alone(t);
    out[on] = { d: lead, side: curve(shape.on, t) * inside };
    out[by] = { d: lead + curve(shape.gap, t), side: curve(shape.by, t) * inside };
    return out;
  };
  const frames = [];
  for (let t = -BEFORE; t <= AFTER; t += DT) {
    const a = put(t), b = put(t + DT);
    frames.push(a.map((c, i) => ({ ...c, v: (b[i].d - c.d) / DT, stopped: false, since: 0 })));
  }
  return frames;
}

// One half of a race as the clips to show, one after the other, each to be called
// for when it is due. `cars` are in
// grid order, as in the flat film (`mid`, and `end` and `out` once they are
// known). `start`: { id, ms } for whoever made one themselves; ms is null for
// moving too early.
const LAUNCH = { early: -2, great: 2, good: 1, fine: 0, slow: -1 }; // places off the line
// `start`: whether the first half begins on the grid or is joined halfway.
export function makeClips(track, cars, { half, duel, start: standing = false }) {
  const count = cars.length;
  const me = cars.findIndex((c) => c.me);
  const grid = cars.map((_, i) => i);
  const by = (of) => [...grid].sort((a, b) => of(a) - of(b));
  const mid = by((i) => cars[i].mid);
  if (!half) {
    // A fast piece of road, so that the picture does not stop in a corner.
    let spot = LAP_M * 0.5, fastest = -1;
    for (let d = LAP_M * 0.25; d < LAP_M * 0.85; d += 20) {
      let v = Infinity;
      for (let x = -60; x < 160; x += 20) v = Math.min(v, track.speedAt(d + x));
      if (v > fastest) [fastest, spot] = [v, d];
    }
    // As it stood a little earlier: whoever won or lost places does it again here.
    const before = by((i) => cars[i].mid + clamp(i + 1 - cars[i].mid, -1.6, 1.6));
    const lead = before.indexOf(me) * 0.35;
    const seconds = 8;
    const later = () => clipOf(best(track, me, mid, { count, order: before, front: backFrom(track, spot, seconds - lead), until: (f, t) => t >= seconds }), { me, line: Infinity, title: "Halfway" });
    if (!standing) return [later];
    // Out of the first corners: some of what happens until halfway.
    const early = by((i) => (i + cars[i].mid) / 2 - (LAUNCH[cars[i].start?.id] ?? 0) - (i === me ? 0.01 : 0));
    let corner = 40;
    while (corner < 1100 && track.speedAt(corner) > 60) corner += STEP_M;
    const out = corner + 170;
    const start = drive(track, {
      count, order: grid, goal: early, standing: true, front: -5, late: (i) => (cars[i].start ? 0.1 + clamp(((cars[i].start.ms ?? 250) - 250) / 1000, 0, 1.1) : 0.05 + dice(i, 7) * 0.18),
      until: (f, t) => t > 11 && (f[me].d > out || t > 20),
    });
    // The second is only worked out when its turn comes: the lights have just gone
    // out, and that is no moment to keep anybody waiting.
    return [() => clipOf(start, { me, line: Infinity, title: null }), later];
  }
  const goal = by((i) => cars[i].end);
  const gone = cars.map((c, i) => (c.out ? 3.5 + dice(i, 4) * 3 : Infinity));
  // A fight comes first, and the last lap goes on from how it ended.
  let fight = null;
  if (duel) {
    const { by: a, on: b, past } = duel;
    const spot = Math.min(mid.indexOf(a), mid.indexOf(b));
    const others = mid.filter((i) => i !== a && i !== b);
    const pair = past ? [a, b] : [b, a];
    others.splice(spot, 0, ...pair);
    mid.splice(0, mid.length, ...others);
    const other = cars[a === me ? b : a].name;
    // "wide" only when somebody tries and fails; "cover" is a door that was shut.
    const shape = past ? "past" : duel.cover ? "cover" : "wide";
    const said = { past: a === me ? `Past ${other}` : `${other} is past`, wide: a === me ? "Too wide" : `${other} runs wide`, cover: b === me ? `${other} stays behind` : "No way past" }[shape];
    fight = () => clipOf(duelFrames(track, mid, duel, DUELS[shape]), { me, line: Infinity, title: "Duel", duel, said, saidAt: BEFORE + (shape === "past" ? 1.1 : shape === "wide" ? 1.2 : 0.4) });
    fight.title = a === me ? `You against ${other}` : `${other} attacks`;
  }
  const lead = mid.indexOf(me) * 0.35;
  let over = null;
  const last = () => best(track, me, goal, {
    count, order: mid, gone, front: backFrom(track, LAP_M, 12 - lead),
    until: (f, t) => {
      if (!t) over = null;
      if (over == null && (f[me].d >= LAP_M || (cars[me].out && t > 9))) over = t;
      return over != null && t > over + 1.8;
    },
  });
  const flag = () => clipOf(last(), { me, line: LAP_M, title: "Last lap" });
  flag.title = "Last lap";
  return fight ? [fight, flag] : [flag];
}
