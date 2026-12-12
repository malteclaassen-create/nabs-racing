import test from "node:test";
import assert from "node:assert/strict";
import { makeCircuit, updateMotion, interpolate, driverSample, chaseView, roadCentre } from "./liveCircuit.mjs";
import { notePlayout, stepPlayout, holdPlayout } from "./livePlayout.mjs";

const circuit = makeCircuit([[10, 20], [15, 20], [110, 20], [110, 120], [10, 120], [10, 20]]);
const progress = s => ({ s, world: false });
const position = (x, z) => ({ ...circuit.project(x, z), s: .1, world: true });

test("the camera stays on the measured centre while two cars run side by side", () => {
  const road = {
    left: [[0,-4], [1000,-4], [1000,996], [0,996]],
    right: [[0,10], [1000,10], [1000,1010], [0,1010]],
  };
  const track = makeCircuit(roadCentre(road));
  const sample = (x,z) => driverSample({ pos: { x,z }, spline: x/4000 }, track, true);
  const run = z => {
    const a = updateMotion(null, sample(300,z), 0, track);
    return updateMotion(a, sample(350,z), 700, track);
  };
  const left = run(1), right = run(5);
  for (const now of [0, 350, 700]) {
    const a = interpolate(left, now, track), b = interpolate(right, now, track);
    assert.ok(Math.abs((b.y-a.y) / track.metre - 4) < 1e-8);
    assert.deepEqual(chaseView(a, track), chaseView(b, track));
    assert.equal(chaseView(a, track).y, track.project(300,3).y);
    assert.equal(chaseView(a, track).angle, 0);
  }
});

test("lateral movement and start/finish preserve the measured coordinates", () => {
  const track = makeCircuit(Array.from({ length: 720 }, (_, i) => {
    const a = i * Math.PI / 360;
    return [500*Math.cos(a), 500*Math.sin(a)];
  }));
  const start = driverSample({ pos: { x: 498, z:-20 }, spline: .994 }, track, true);
  const end = driverSample({ pos: { x: 502, z:20 }, spline: .006 }, track, true);
  const car = updateMotion(updateMotion(null, start, 0, track), end, 700, track);
  const mid = interpolate(car, 350, track);
  assert.ok(Math.abs(mid.s - 1) < .001);
  assert.ok(Math.abs(chaseView(mid, track).angle - 90) < 1);
  const last = interpolate(car, 700, track);
  assert.ok(Math.hypot(last.x-end.x, last.y-end.y) < 1e-8);
});

test("a progress-only live sample has no invented lane offset", () => {
  const fallback = driverSample({ spline: .125 }, circuit, false);
  assert.equal(fallback.lateral, 0);
  const car = updateMotion(null, fallback, 0, circuit);
  assert.equal(interpolate(car, 25, circuit).y, circuit.at(.125).y);
});

test("irregularly spaced track points and world coordinates share one scale", () => {
  assert.deepEqual(circuit.at(.125), circuit.project(60, 20));
  assert.deepEqual(circuit.at(-.25), circuit.project(10, 120));
  assert.deepEqual(circuit.at(1), circuit.at(0));
  assert.equal(circuit.heading(.125), 0);
  assert.equal(circuit.heading(.375), 90);
});

test("crossing the line follows the corner instead of crossing the infield", () => {
  const initial = updateMotion(null, progress(.99), 0, circuit);
  const next = updateMotion(initial, progress(.01), 700, circuit);
  const mid = interpolate(next, 350, circuit);
  assert.equal(mid.s, 1);
  assert.equal(mid.x, circuit.centre(0).x);
  assert.equal(mid.y, circuit.centre(0).y);
  assert.ok(Math.hypot(mid.x + 75, mid.y + 75) < circuit.metre);
  assert.equal(updateMotion(next, progress(.01), 900, circuit), next);
});

test("world samples preserve offsets and adding a sample does not change buffered positions", () => {
  const initial = updateMotion(null, position(20, 23), 0, circuit);
  const next = updateMotion(initial, position(24, 23), 700, circuit);
  assert.equal(updateMotion(next, position(24, 23), 900, circuit), next);
  const mid = interpolate(next, 350, circuit);
  assert.equal(mid.x, circuit.project(22, 23).x);
  assert.equal(mid.y, circuit.project(22, 23).y);
  const earlier = updateMotion(next, position(26, 23), 1050, circuit);
  assert.deepEqual(interpolate(earlier, 350, circuit), mid);
  assert.equal(interpolate(earlier, 1050, circuit).x, circuit.project(26, 23).x);
});

test("the playback clock covers late frames and eases instead of jumping", () => {
  const pc = { frames: [], target: null, lag: null };
  // A reading every 200ms of server time, each arriving 40ms after it was sent:
  // a car's next reading is here 240ms after its previous one was taken.
  for (let i = 0; i < 10; i++) notePlayout(pc, 1e6 + i * 200, 40 + i * 200, i ? 40 + i * 200 - (1e6 + (i - 1) * 200) : null);
  assert.equal(pc.target + 1e6, 240 + 80);
  // One frame held up by half a second: the delay must grow to cover it…
  notePlayout(pc, 1e6 + 2000, 2540, 2540 - (1e6 + 1800));
  assert.equal(pc.target + 1e6, 740 + 80);
  // …but gently, never by more than 15% of the time that passed.
  const before = pc.lag;
  stepPlayout(pc, 16);
  assert.ok(pc.lag > before && pc.lag - before <= 16 * 0.15 + 1e-9);
});

test("a constant-speed car moves the same distance at every frame despite packet jitter", () => {
  const pc = { frames: [], target: null, lag: null };
  const jitter = [0, 30, -40, 85, -25, 16, 60, -10];
  let path, last, prev;
  for (let t = 0, i = 0; t < 8000; t += 10) {
    if (t >= i*200 + 100 + jitter[i % jitter.length]) {
      path = updateMotion(path, position(20 + i * .4, 21), i*200, circuit);
      notePlayout(pc, i*200, t, prev == null ? null : t - prev);
      prev = i*200;
      i++;
    }
    stepPlayout(pc, 10);
    // The first stretch is the delay growing to the connection's jitter.
    if (t < 3000) continue;
    const p = interpolate(path, t - pc.lag, circuit);
    if (last) {
      const step = p.x - last.x;
      assert.ok(step > .03 * .8 && step < .03 * 1.2, `step ${step} at ${t}`);
    }
    last = p;
  }
});

test("the 3D playback waits at the newest reading instead of jumping past it", () => {
  const pc = { frames: [[40, 300]], target: 380, lag: 380 };
  // Readings stopped at server time 1000; at page time 2000 the playhead
  // (2000 - 380) would be past it: the delay grows so it stays at 1000.
  holdPlayout(pc, 2000, 1000);
  assert.equal(pc.lag, 1000);
  // Never more than three seconds beyond the quickest delivery.
  holdPlayout(pc, 60000, 1000);
  assert.equal(pc.lag, 40 + 3000);
  // Within the data, nothing changes.
  const lag = pc.lag;
  holdPlayout(pc, 4000, 2000);
  assert.equal(pc.lag, lag);
});

test("a jump to the garage or a long reconnect never animates across the circuit", () => {
  const initial = updateMotion(null, position(20, 23), 0, circuit);
  const garage = updateMotion(initial, position(100, 80), 600, circuit);
  assert.equal(interpolate(garage, 600, circuit).x, circuit.project(100, 80).x);
  const late = updateMotion(initial, position(21, 23), 5000, circuit);
  assert.equal(interpolate(late, 5000, circuit).x, circuit.project(21, 23).x);
});
