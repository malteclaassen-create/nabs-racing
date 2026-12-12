import { test } from "node:test";
import assert from "node:assert/strict";
import { kerbSides, tvCameras, tvCameraFor, tvFov, easeInOut } from "./liveTrackDress.mjs";
import { makeCircuit } from "./liveCircuit.mjs";

// A stadium: two 400 m straights joined by two 60 m-radius half circles.
function stadium(step = 3) {
  const pts = [];
  const R = 60, L = 400;
  for (let x = -L / 2; x < L / 2; x += step) pts.push([x, -R]);
  for (let a = -Math.PI / 2; a < Math.PI / 2; a += step / R) pts.push([L / 2 + R * Math.cos(a), R * Math.sin(a)]);
  for (let x = L / 2; x > -L / 2; x -= step) pts.push([x, R]);
  for (let a = Math.PI / 2; a < 1.5 * Math.PI; a += step / R) pts.push([-L / 2 + R * Math.cos(a), R * Math.sin(a)]);
  return pts;
}

test("kerbs go in the corners, on the inside, and not on the straights", () => {
  const pts = stadium();
  const c = pts.map(([x, y]) => ({ x, y }));
  // The lap runs anticlockwise (seen with y up), so the inside is on the left.
  const lefts = c.map((p, i) => {
    const q = c[(i + 1) % c.length];
    const dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy);
    return { x: p.x - (dy / l) * 6, y: p.y + (dx / l) * 6 };
  });
  const rights = c.map((p, i) => ({ x: 2 * p.x - lefts[i].x, y: 2 * p.y - lefts[i].y }));
  const kerbs = kerbSides(c, lefts, rights, 1);
  const midStraight = Math.round(200 / 3 / 2);
  assert.deepEqual(kerbs[midStraight], { left: false, right: false });
  const corner = Math.round(400 / 3 + (Math.PI * 60) / 3 / 2);
  assert.equal(kerbs[corner].left, true);
  assert.equal(kerbs[corner].right, true); // 60 m radius: tight enough for both sides
  const share = kerbs.filter((k) => k.left).length / kerbs.length;
  assert.ok(share > 0.3 && share < 0.55, `kerbs on ${share} of the lap`);
});

test("TV cameras cover the lap in order and stand off the road", () => {
  const circuit = makeCircuit(stadium());
  const cams = tvCameras(circuit);
  assert.ok(cams.length >= 6);
  for (let i = 0; i < cams.length; i++) assert.equal(tvCameraFor(cams, cams[i].s), i);
  assert.equal(tvCameraFor(cams, 0.9999), cams.length - 1);
  assert.equal(tvCameraFor(cams, 1.2), tvCameraFor(cams, 0.2));
  for (const cam of cams) {
    const nearest = Math.min(...circuit.points.map((p) => Math.hypot(p.x - cam.x, p.y - cam.y)));
    assert.ok(nearest / circuit.metre > 13, `camera ${nearest / circuit.metre} m from the road`);
  }
});

test("TV zoom holds a car's size and the flight eases", () => {
  assert.ok(tvFov(20) > tvFov(200));
  assert.equal(tvFov(1e6), 6);
  assert.equal(tvFov(1), 45);
  assert.equal(easeInOut(0), 0);
  assert.equal(easeInOut(1), 1);
  assert.equal(easeInOut(0.5), 0.5);
  assert.ok(easeInOut(0.1) < 0.1 && easeInOut(0.9) > 0.9);
});

test("the circuit gives heights and slope along the lap", () => {
  const pts = stadium();
  const heights = pts.map((_, i) => (i < pts.length / 2 ? (i / (pts.length / 2)) * 20 : 20 - ((i - pts.length / 2) / (pts.length / 2)) * 20));
  const c = makeCircuit(pts, null, heights);
  assert.ok(Math.abs(c.elevation(0)) < 0.5);
  assert.ok(Math.abs(c.elevation(0.5) - 20) < 0.5);
  assert.ok(c.grade(0.25) > 0 && c.grade(0.75) < 0);
  const flat = makeCircuit(pts);
  assert.equal(flat.elevation(0.3), 0);
  assert.equal(flat.grade(0.3), 0);
});
