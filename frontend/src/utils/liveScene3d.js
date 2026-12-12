import * as T from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { makeCircuit, interpolate, updateMotion, roadCentre, driverSample, chaseView } from "./liveCircuit.mjs";
import { PLAYOUT_AWAY_MS, notePlayout, stepPlayout, holdPlayout } from "./livePlayout.mjs";
import { kerbSides, tvCameras, tvCameraFor, tvFov, easeInOut, TV_HEIGHT_M } from "./liveTrackDress.mjs";
import { FORMULA_PAINT } from "./formula25Model.js";
export { loadFormula25 } from "./formula25Model.js";

// The 3D view of the live map (components/LiveTrack3D.jsx). The cars come from
// the same two sources as the 2D map: the board (every 700ms) says WHICH cars
// are out, the position fast-lane (~5 a second, `push`) WHERE they are, and
// both are played back on the server's clock through the 2D map's own
// playback delay (livePlayout.mjs). The board's position only moves a car the
// fast-lane has not mentioned for FAST_LANE_HOLD_MS, as in the 2D map.
//
// The road lies on the lap's real heights where the backend has them (from
// the AI file), with a chequered start line, the two sector lines and kerbs
// in the corners (liveTrackDress.mjs). Cars sit on those heights and tip
// with the slope.
//
// CAMERAS, for a followed car (`setMode`): "chase" rides behind it, "tv" cuts
// between cameras standing beside the track, "heli" hangs above and behind.
// Picking a car, changing camera or going back to the whole circuit flies the
// camera over rather than cutting; the TV cameras cut, as on television.
const FAST_LANE_HOLD_MS = 8000;
// A stylised outline has no scale of its own: a lap of about this many metres.
const SCHEMATIC_LAP_M = 5000;
const FLY_MS = 1100;
// The way in from the 2D map (`intro`, playIntro): the scene first holds the
// circuit straight from above, framed and turned as the 2D map has it, so the
// 2D map can fade into it; then the camera swings down into the 3D view.
const INTRO_MS = 1800;

function outlinePoints(path) {
  const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
  shape.setAttribute("d", path);
  const length = shape.getTotalLength();
  const points = Array.from({ length: 900 }, (_, i) => {
    const p = shape.getPointAtLength(length * i / 900);
    return [p.x, p.y];
  });
  // Soften the vertices of the schematic SVG before adding width. This keeps
  // the shoulders from folding back across tight chicanes at map scale.
  return points.map((_, i) => {
    let x = 0, z = 0;
    for (let j = -5; j <= 5; j++) {
      const p = points[(i + j + points.length) % points.length];
      x += p[0] * (6 - Math.abs(j));
      z += p[1] * (6 - Math.abs(j));
    }
    return [x / 36, z / 36];
  });
}

// The replay viewer can have disabled automatic sRGB conversion.
function tint(hex) {
  const c = new T.Color(hex);
  return T.ColorManagement.enabled ? c : c.convertSRGBToLinear();
}

// Each lane of road as edge pairs on the plane, with a height for each, the
// same left/right polylines as the telemetry viewer. A plain 14 m ribbon is
// the fallback for a line without measured edges.
function laneSections(circuit, edges, pit = false) {
  const m = circuit.metre;
  const n = edges?.left.length ?? Math.ceil(circuit.length / (4 * m));
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = edges ? circuit.project(...edges.left[i]) : circuit.lane(i / n, -7 * m);
    const b = edges ? circuit.project(...edges.right[i]) : circuit.lane(i / n, 7 * m);
    const h = edges?.height?.[i] ?? (pit ? 0 : circuit.elevation(i / n));
    out.push({ a, b, h });
  }
  return out;
}

const KERB_RED = 0xd8262e;
const KERB_WHITE = 0xe7edf5;
const KERB_STRIPE_M = 1.6;

function buildRoad(circuit, road) {
  const vertices = [], colors = [];
  const m = circuit.metre;
  const lane = (edges, pit = false) => {
    const rows = laneSections(circuit, edges, pit);
    const n = rows.length;
    const sections = rows.map(({ a, b, h }) => {
      const width = Math.hypot(b.x - a.x, b.y - a.y) || m;
      const dx = (b.x - a.x) / width, dy = (b.y - a.y) / width;
      const edge = (p, metres, lift = 0) => [p.x + metres * m * dx, (h + lift - (pit ? .03 : 0)) * m, p.y + metres * m * dy];
      return [
        edge(a, -3, -.08), edge(a, -.9), edge(a, 0), edge(a, .16),
        edge(b, -.16), edge(b, 0), edge(b, .9), edge(b, 3, -.08),
      ];
    });
    // Kerbs on the lap only: the pit lane's bends are not corners.
    const kerbs = pit || !edges ? null : kerbSides(
      rows.map(({ a, b }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })),
      rows.map(({ a }) => a), rows.map(({ b }) => b), m,
    );
    let along = 0;
    const base = [0x21384a, 0x374963, 0xe7edf5, pit ? 0x414f64 : 0x536076, 0xe7edf5, 0x374963, 0x21384a].map(tint);
    const red = tint(KERB_RED), white = tint(KERB_WHITE);
    for (let i = 0; i < (pit ? n - 1 : n); i++) {
      const a = sections[i], b = sections[(i + 1) % n];
      const stripe = Math.floor(along / KERB_STRIPE_M) % 2 ? white : red;
      along += Math.hypot(rows[(i + 1) % n].a.x - rows[i].a.x, rows[(i + 1) % n].a.y - rows[i].a.y) / m;
      base.forEach((c, j) => {
        let colour = c;
        if (kerbs && (j === 1 || j === 2) && kerbs[i].left) colour = stripe;
        if (kerbs && (j === 4 || j === 5) && kerbs[i].right) colour = stripe;
        vertices.push(...a[j], ...b[j], ...a[j + 1], ...a[j + 1], ...b[j], ...b[j + 1]);
        for (let k = 0; k < 6; k++) colors.push(colour.r, colour.g, colour.b);
      });
    }
  };
  lane(road?.track);
  if (road?.pit) lane(road.pit, true);
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  return new T.Mesh(geo, new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide }));
}

// The chequered start line (lap share 0, where both the road and the lap
// start) and the two sector lines (`sectorLines`, per cent of the lap, as
// the 2D map marks them), painted across the road just above it.
const SECTOR_LINE = 0xf4c410;
function buildMarks(circuit, road, sectorLines) {
  const m = circuit.metre;
  const rows = laneSections(circuit, road?.track);
  const n = rows.length;
  const vertices = [], colors = [];
  const quad = (p, q, r, s, c) => {
    vertices.push(...p, ...q, ...r, ...r, ...q, ...s);
    for (let k = 0; k < 6; k++) colors.push(c.r, c.g, c.b);
  };
  // A strip across the road at pair i, `rowsM` deep and split into squares.
  const strip = (i, depthM, squaresAcross, paint) => {
    const { a, b, h } = rows[((i % n) + n) % n];
    const next = rows[((i + 1) % n + n) % n];
    const width = Math.hypot(b.x - a.x, b.y - a.y) || m;
    const ux = (b.x - a.x) / width, uy = (b.y - a.y) / width; // across
    const fx = (next.a.x + next.b.x - a.x - b.x) / 2, fy = (next.a.y + next.b.y - a.y - b.y) / 2;
    const fl = Math.hypot(fx, fy) || 1;
    const vx = fx / fl, vy = fy / fl; // along
    const y = (h + .025) * m;
    const across = squaresAcross || 1;
    const rowsDeep = Math.max(1, Math.round(depthM));
    for (let r = 0; r < rowsDeep; r++) {
      for (let c = 0; c < across; c++) {
        const at = (cc, rr) => [
          a.x + ux * width * cc / across + vx * m * depthM * rr / rowsDeep,
          y,
          a.y + uy * width * cc / across + vy * m * depthM * rr / rowsDeep,
        ];
        quad(at(c, r), at(c + 1, r), at(c, r + 1), at(c + 1, r + 1), paint(r, c));
      }
    }
  };
  const black = tint(0x0b0f17), white = tint(0xf4f6f9), amber = tint(SECTOR_LINE);
  const { a: a0, b: b0 } = rows[0];
  const across = Math.max(6, Math.round(Math.hypot(b0.x - a0.x, b0.y - a0.y) / m));
  strip(0, 2, across, (r, c) => ((r + c) % 2 ? black : white));
  if (Array.isArray(sectorLines)) {
    for (const pct of sectorLines) strip(Math.round(pct / 100 * n), .6, 1, () => amber);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  return new T.Mesh(geo, new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide }));
}

// Share the GLB geometry across the entire field. One draw call per material
// irrespective of the grid size, with a different Team colour per instance.
function makeField(scene, template, capacity) {
  const parts = [];
  function batch(geometry, material, transform, paint) {
    const mesh = new T.InstancedMesh(geometry, material, capacity);
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    scene.add(mesh);
    parts.push({ mesh, transform, paint });
    return mesh;
  }
  template.updateMatrixWorld(true);
  template.traverse(o => {
    if (!o.isMesh) return;
    const paint = o.material.name === FORMULA_PAINT;
    const material = o.material.clone();
    if (paint) material.color.set(0xffffff);
    batch(o.geometry, material, o.matrixWorld, paint);
  });
  const shadow = batch(new T.CircleGeometry(1, 24), new T.MeshBasicMaterial({
    color: 0x030615, transparent: true, opacity: .48, depthWrite: false,
  }), new T.Matrix4().makeRotationX(-Math.PI/2).scale(new T.Vector3(2.95, 1.14, 1)), false);
  const matrix = new T.Matrix4();
  return {
    capacity,
    colors(drivers) {
      for (const { mesh, paint } of parts) {
        mesh.count = drivers.length;
        if (!paint) continue;
        drivers.forEach((d, i) => mesh.setColorAt(i, tint(d.color)));
        mesh.instanceColor.needsUpdate = true;
      }
    },
    draw(transform, i) {
      for (const { mesh, transform: local } of parts) {
        mesh.setMatrixAt(i, matrix.multiplyMatrices(transform, local));
        mesh.instanceMatrix.needsUpdate = true;
      }
    },
    dispose() {
      for (const { mesh } of parts) {
        scene.remove(mesh);
        mesh.dispose();
        mesh.material.dispose();
      }
      shadow.geometry.dispose();
    },
  };
}

// How each camera sees: how close it clips, how far, and how far the haze.
const VIEW = {
  chase: { near: .25, far: 195, fogFrom: 60, fogTo: 190, labelsTo: 85 },
  heli: { near: 1, far: 520, fogFrom: 170, fogTo: 480, labelsTo: 170 },
  tv: { near: .5, far: 900, fogFrom: 260, fogTo: 850, labelsTo: 260 },
};

export function createScene(stage, template, line, outline, pick, edges, onLost = null, { sectorLines = null, mode: startMode = "chase", intro = null } = {}) {
  const centre = edges ? roadCentre(edges.track) : line;
  // The uncalibrated SVG is for lap-progress demos and estimated positions.
  const circuit = centre
    ? makeCircuit(centre, null, edges?.track?.height ?? null)
    : makeCircuit(outlinePoints(outline), SCHEMATIC_LAP_M);
  const m = circuit.metre;
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  const canvas = renderer.domElement;
  canvas.style.cursor = "grab";
  canvas.setAttribute("aria-label", "3D circuit");
  // The graphics driver can take the context away (a sleeping laptop, a
  // crashed GPU process); the page then offers the 2D map instead.
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    onLost?.();
  });
  stage.append(canvas);
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(40, 1, .05, 1600);
  const controls = new OrbitControls(camera, canvas);
  controls.minPolarAngle = .04;
  controls.maxPolarAngle = Math.PI * .46;
  controls.minDistance = 7;
  controls.screenSpacePanning = false;
  const road = buildRoad(circuit, edges);
  const marks = buildMarks(circuit, edges, sectorLines);
  const fog = new T.Fog(tint(0x152338), 60*m, 190*m);
  const grid = new T.GridHelper(900, 120, 0x729bd0, 0x729bd0);
  grid.position.y = -.65;
  grid.material.transparent = true;
  grid.material.opacity = .075;
  const key = new T.DirectionalLight(0xfff6f1, 2.45);
  key.position.set(3, 7, 3);
  const rim = new T.DirectionalLight(0xb7d4ff, 3);
  rim.position.set(-1, 2, -4);
  scene.add(grid, road, marks, key, rim, new T.HemisphereLight(0xfffaff, 0x8292bb, 1.65));
  const cams = tvCameras(circuit);

  let width, height, follow = null, mode = VIEW[startMode] ? startMode : "chase";
  let cars = new Map(), ordered = [], field;
  const playout = { frames: [], target: null, lag: null };
  let newest = null; // the newest reading of the whole field, server time
  const hasWorld = !!centre;
  let chaseAngle, lastFrame;
  // Where the camera looks right now, and a flight in progress: from where,
  // looking at what, since when.
  const look = new T.Vector3();
  let fly = null;
  const wantPos = new T.Vector3();
  const wantLook = new T.Vector3();

  // The whole circuit, at an angle, the long axis along the long side of the
  // viewport (phones included).
  function overviewPose(pos, target) {
    target.set(0, 0, 0);
    const side = circuit.portrait === (width >= height);
    const dir = new T.Vector3(side ? 1 : .09, 1.34, side ? -.12 : 1).normalize();
    const probe = new T.PerspectiveCamera(camera.fov, camera.aspect);
    probe.position.copy(dir);
    probe.lookAt(target);
    probe.updateMatrixWorld();
    const p = new T.Vector3();
    const tan = Math.tan(40 * Math.PI / 360);
    let distance = 1;
    for (const point of circuit.points) {
      p.set(point.x, 0, point.y).applyMatrix4(probe.matrixWorldInverse);
      distance = Math.max(distance, p.z + 1 + Math.max(
        (Math.abs(p.x) + 5) / (tan * camera.aspect * .94),
        (Math.abs(p.y) + 5) / (tan * .79)
      ));
    }
    pos.copy(dir).setLength(distance);
    return distance;
  }
  // Clipping and haze for the whole circuit, or for a camera near a car:
  // [near, far, haze from, haze to], in scene units. The whole circuit has
  // haze too, too far away to be seen, so a flight can thin it out smoothly.
  const OPEN = [.05, 1600, 4000, 8000];
  const viewOf = (close) => {
    if (!close) return OPEN;
    const v = VIEW[mode];
    return [v.near * m, v.far * m, v.fogFrom * m, v.fogTo * m];
  };
  scene.fog = fog;
  function applyView([near, far, from, to], fov = camera.fov) {
    camera.near = near;
    camera.far = far;
    camera.fov = fov;
    fog.near = from;
    fog.far = to;
    camera.updateProjectionMatrix();
  }
  let shown = OPEN; // the view as it is right now
  function viewFor(close) {
    grid.visible = !close;
    shown = viewOf(close);
    applyView(shown);
  }
  // A flight from wherever the camera is now, keeping what it sees (zoom,
  // haze, car size) as it is and blending to the new view on the way.
  function startFly(now = performance.now()) {
    fly = { from: camera.position.clone(), fromLook: look.clone(), start: now, fromView: shown, fromFov: camera.fov };
    controls.enabled = false;
  }
  // How big a car is drawn for a camera `d` scene units from what it looks
  // at: true size up close, and further out a size that stays the same on
  // screen, up to the map icon of the whole circuit. One rule for every
  // camera and every moment of a flight, so a car never jumps in size.
  let iconScale = 1, iconPerUnit = 1 / 120;
  const carScale = (d) => T.MathUtils.clamp(d * iconPerUnit, m, iconScale);
  // Lite graphics and reduced motion show each car where it was last seen,
  // and the camera jumps instead of flying.
  const instant = () => document.documentElement.classList.contains("fx-lite")
    || !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  // The intro: `hold` is the view from straight above while the 2D map fades
  // out over it, `orbit` the swing from there into the 3D view.
  let introPending = !!intro;
  let hold = null;
  let orbit = null;
  // The circuit from straight above, as the 2D map shows it: what the 2D map
  // frames (`intro.frame`, in the same units as the line, the map picture's
  // corners or the outline's box) filling the box the way the 2D map fills
  // it, x to the right and z down, or turned a quarter for a tall circuit
  // the 2D map lays on its side (`intro.rotated`: z to the left, x down).
  function topDown() {
    let xs, zs;
    if (intro?.frame) {
      const [x0, z0, x1, z1] = intro.frame;
      const a = circuit.project(x0, z0), b = circuit.project(x1, z1);
      xs = [a.x, b.x];
      zs = [a.y, b.y];
    } else {
      xs = circuit.points.map((p) => p.x);
      zs = circuit.points.map((p) => p.y);
    }
    const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const across = intro?.rotated ? maxZ - minZ : maxX - minX;
    const down = intro?.rotated ? maxX - minX : maxZ - minZ;
    const tan = Math.tan(20 * Math.PI / 180);
    const d = Math.max(down / 2 / tan, across / 2 / (tan * camera.aspect));
    const centre = new T.Vector3((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
    // A hair off vertical, towards what is to be the bottom of the picture,
    // so "up" on screen is decided (straight down it is not).
    const tilt = .0015;
    const az = intro?.rotated ? Math.PI / 2 : 0;
    const pos = centre.clone().add(new T.Vector3(Math.sin(az) * Math.sin(tilt) * d, Math.cos(tilt) * d, Math.cos(az) * Math.sin(tilt) * d));
    return { pos, look: centre, d, az, tilt };
  }
  function holdTopDown() {
    hold = topDown();
    camera.position.copy(hold.pos);
    look.copy(hold.look);
    camera.lookAt(look);
    controls.enabled = false;
  }
  // From the view from above into the 3D view: down to the whole circuit at
  // an angle, or straight to a car somebody already picked.
  function playIntro(now = performance.now()) {
    if (!hold) return;
    const from = hold;
    hold = null;
    if (follow != null) {
      startFly(now);
      return;
    }
    overviewPose(wantPos, wantLook);
    const rel = wantPos.clone().sub(wantLook);
    const r1 = rel.length();
    const a1 = Math.atan2(rel.x, rel.z);
    orbit = {
      start: now,
      r0: from.d, r1,
      p0: from.tilt, p1: Math.acos(rel.y / r1),
      a0: from.az, a1: from.az + Math.atan2(Math.sin(a1 - from.az), Math.cos(a1 - from.az)),
      l0: from.look.clone(), l1: wantLook.clone(),
    };
  }
  // Straight to the whole circuit, no flight (first frame, a new width).
  function reset() {
    fly = null;
    follow = null;
    viewFor(false);
    controls.enabled = true;
    canvas.style.cursor = "grab";
    const distance = overviewPose(camera.position, controls.target);
    iconScale = T.MathUtils.clamp(Math.sqrt(distance / 120), .65, 1.25);
    iconPerUnit = iconScale / distance;
    look.copy(controls.target);
    controls.maxDistance = distance * 1.65;
    // Close enough to see a car at its true size, no closer.
    controls.minDistance = 12 * m;
    camera.lookAt(controls.target);
    controls.update();
    if (introPending || hold) {
      introPending = false;
      if (!instant()) holdTopDown();
    }
  }
  let framedWidth = null;
  function resize() {
    width = Math.max(stage.clientWidth, 1);
    height = Math.max(stage.clientHeight, 1);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    canvas.style.width = canvas.style.height = "100%";
    // Only a new width frames the circuit again. A phone's address bar
    // coming and going changes the height alone, and must not throw away
    // where somebody has turned and zoomed the view to.
    if (!follow && !fly && !orbit && width !== framedWidth) {
      framedWidth = width;
      reset();
    }
  }
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(stage);

  function select(want) {
    if (want === follow) return;
    const from = follow;
    follow = want;
    chaseAngle = null;
    canvas.style.cursor = want == null ? "grab" : "pointer";
    // Still above, waiting for the 2D map to fade: playIntro goes to the car.
    if (hold) return;
    orbit = null;
    if (from == null && want == null) return;
    startFly();
  }

  // A new board: which cars are out, their tags and colours, the followed car,
  // and a position for each car the fast-lane is not moving.
  function update(drivers, selected, boardTime, arrival = performance.now()) {
    const next = new Map();
    let need = null;
    let fed = false;
    for (const d of drivers) {
      let car = cars.get(d.guid);
      if (!car) {
        const label = document.createElement("span");
        label.style.cssText = "position:absolute;top:0;left:0;pointer-events:none;color:white;background:#080e1eee;border-radius:4px;padding:2px 6px;border-left:3px solid;font:700 11px/15px monospace;white-space:nowrap;box-shadow:0 2px 6px #0005";
        stage.append(label);
        car = { label, motion: null, fastAt: null };
      }
      const fast = car.fastAt != null && arrival - car.fastAt < FAST_LANE_HOLD_MS;
      if ((!fast || !car.motion) && Number.isFinite(boardTime)) {
        const before = car.motion?.at(-1)?.time;
        const motion = updateMotion(car.motion, driverSample(d, circuit, hasWorld), boardTime, circuit);
        if (motion !== car.motion) {
          fed = true;
          if (before != null && boardTime - before < PLAYOUT_AWAY_MS) need = Math.max(need ?? -Infinity, arrival - before);
          car.motion = motion;
          newest = Math.max(newest ?? -Infinity, boardTime);
        }
      }
      car.label.textContent = d.rank + " " + d.code + (d.pit ? " PIT" : "");
      car.label.style.borderColor = d.color;
      car.pit = d.pit;
      if (car.motion) next.set(d.guid, car);
      else car.label.remove();
    }
    for (const [id, car] of cars) if (!next.has(id)) car.label.remove();
    cars = next;
    ordered = Array.from(cars.values());
    if (fed) notePlayout(playout, boardTime, arrival, need);
    if (!field || field.capacity < cars.size) {
      field?.dispose();
      field = makeField(scene, template, Math.max(32, cars.size * 2));
    }
    field.colors(drivers.filter(d => cars.has(d.guid)));
    select(selected != null && cars.has(selected) ? selected : null);
  }

  // A frame of the position fast-lane: [id, x, z, spline, age] rows, `t` on
  // the server's clock, `arrival` on this page's. Cars the board has not put
  // on the map yet are skipped, as in the 2D map.
  function push(rows, t, arrival) {
    if (!Array.isArray(rows) || typeof t !== "number") return;
    let need = null;
    let seen = false;
    for (const [id, x, z, spline, age] of rows) {
      const car = cars.get(id);
      if (!car) continue;
      seen = true;
      car.fastAt = arrival;
      const ts = t - (Number(age) || 0);
      const before = car.motion?.at(-1)?.time;
      const motion = updateMotion(car.motion, driverSample({ pos: { x, z }, spline }, circuit, hasWorld), ts, circuit);
      if (motion === car.motion) continue;
      if (before != null && ts - before < PLAYOUT_AWAY_MS) need = Math.max(need ?? -Infinity, arrival - before);
      car.motion = motion;
      newest = Math.max(newest ?? -Infinity, ts);
    }
    if (seen) notePlayout(playout, t, arrival, need);
  }

  function setMode(next) {
    if (!VIEW[next] || next === mode) return;
    mode = next;
    chaseAngle = null;
    if (follow != null) startFly();
  }

  // Where the camera of the current mode wants to be for the followed car.
  // Returns the field of view it wants (TV zooms), or null for the default.
  const shareOfMetres = (metres) => metres * m / circuit.length;
  function poseFor(target, dt, gap) {
    const view = chaseView(target, circuit);
    const a = view.angle * Math.PI / 180;
    // Damp the yaw, taking the short way round across ±180°.
    if (chaseAngle == null || gap > 350) chaseAngle = a;
    chaseAngle += Math.atan2(Math.sin(a - chaseAngle), Math.cos(a - chaseAngle)) * (1 - Math.exp(-dt / 85));
    const dx = Math.cos(chaseAngle), dz = Math.sin(chaseAngle);
    const ground = circuit.elevation(target.s);
    if (mode === "tv") {
      const cam = cams[tvCameraFor(cams, target.s)];
      const camGround = circuit.elevation(cam.s);
      wantPos.set(cam.x, (camGround + TV_HEIGHT_M) * m, cam.y);
      wantLook.set(target.x, (ground + .6) * m, target.y);
      return tvFov(wantPos.distanceTo(wantLook) / m);
    }
    if (mode === "heli") {
      // Above and behind, looking at a point a few metres behind the car,
      // so the car sits a little above the middle of the picture: low in
      // it, it was a speck under the driver panel in the bottom corner.
      wantPos.set(target.x - dx * 24 * m, (ground + 19) * m, target.y - dz * 24 * m);
      wantLook.set(target.x - dx * 3 * m, ground * m, target.y - dz * 3 * m);
      return null;
    }
    const rear = Math.max(18, 15 / camera.aspect);
    const behind = circuit.elevation(target.s - shareOfMetres(rear));
    const ahead = circuit.elevation(target.s + shareOfMetres(3));
    wantPos.set(view.x - dx * rear * m, (Math.max(ground, behind) + 7.3) * m, view.y - dz * rear * m);
    wantLook.set(view.x + dx * 3 * m, (ahead + .38) * m, view.y + dz * 3 * m);
    return null;
  }

  const body = new T.Object3D();
  body.rotation.order = "YZX";
  const projection = new T.Vector3();
  function frame(now) {
    const gap = now - (lastFrame ?? now);
    const dt = Math.min(64, Math.max(0, gap));
    lastFrame = now;
    stepPlayout(playout, dt);
    holdPlayout(playout, now, newest);
    const still = instant();
    const time = playout.lag == null || still ? Infinity : now - playout.lag;
    for (const car of ordered) car.pose = interpolate(car.motion, time, circuit);
    const target = cars.get(follow)?.pose;
    let fov = null;
    if (hold) {
      // Holding the view from above while the 2D map fades out over it.
      camera.position.copy(hold.pos);
      look.copy(hold.look);
      camera.lookAt(look);
    } else if (orbit) {
      // The swing down: round the circuit's middle, by angle and distance,
      // so the picture turns smoothly instead of skating sideways.
      const t = still ? 1 : Math.min(1, (now - orbit.start) / INTRO_MS);
      const e = easeInOut(t);
      const mix = (a, b) => a + (b - a) * e;
      const r = Math.exp(mix(Math.log(orbit.r0), Math.log(orbit.r1)));
      const polar = mix(orbit.p0, orbit.p1);
      const az = mix(orbit.a0, orbit.a1);
      look.lerpVectors(orbit.l0, orbit.l1, e);
      camera.position.set(
        look.x + r * Math.sin(polar) * Math.sin(az),
        look.y + r * Math.cos(polar),
        look.z + r * Math.sin(polar) * Math.cos(az),
      );
      camera.lookAt(look);
      if (t >= 1) {
        orbit = null;
        controls.target.copy(look);
        controls.enabled = true;
        controls.update();
      }
    } else if (target) fov = poseFor(target, dt, gap);
    else if (fly && !fly.home) {
      // Where the whole circuit is seen from, worked out once per flight.
      overviewPose(wantPos, wantLook);
      fly.home = true;
    }
    if (hold || orbit) {
      // The camera is placed above.
    } else if (fly) {
      const t = still ? 1 : Math.min(1, (now - fly.start) / FLY_MS);
      const e = easeInOut(t);
      // Up and over rather than through the scenery, only as much as the
      // flight is long: a change of camera beside one car barely rises.
      const lift = Math.sin(Math.PI * e) * Math.min(fly.from.distanceTo(wantPos) * .2, 60 * m);
      camera.position.lerpVectors(fly.from, wantPos, e);
      camera.position.y += lift;
      look.lerpVectors(fly.fromLook, wantLook, e);
      camera.lookAt(look);
      // Zoom, clipping and haze blend from the old view to the new one.
      const to = viewOf(!!target);
      const [n0, f0, h0, g0] = fly.fromView;
      const mix = (a, b) => a + (b - a) * e;
      // Haze in log steps: the whole circuit's is thousands of units out.
      const lmix = (a, b) => Math.exp(mix(Math.log(a), Math.log(b)));
      applyView([Math.min(n0, to[0]), Math.max(f0, to[1]), lmix(h0, to[2]), lmix(g0, to[3])], mix(fly.fromFov, fov ?? 40));
      if (t >= 1) {
        fly = null;
        if (target) viewFor(true);
        else {
          viewFor(false);
          applyView(shown, 40);
          controls.target.copy(wantLook);
          controls.enabled = true;
          controls.update();
        }
      }
    } else if (target) {
      camera.position.copy(wantPos);
      look.copy(wantLook);
      camera.lookAt(look);
      const want = fov ?? 40;
      if (Math.abs(camera.fov - want) > .01) {
        camera.fov = want;
        camera.updateProjectionMatrix();
      }
    } else {
      controls.update();
      look.copy(controls.target);
    }
    camera.updateMatrixWorld();
    const close = target && !fly && !hold && !orbit;
    // The TV camera stands far off and zooms in: what counts is how far it
    // seems, its distance narrowed by the zoom.
    const scale = close ? m : carScale(camera.position.distanceTo(look) * Math.tan(camera.fov * Math.PI / 360) / Math.tan(20 * Math.PI / 180));
    body.scale.setScalar(scale);
    const labelsTo = (close ? VIEW[mode].labelsTo : Infinity) * m;
    let i = 0;
    const visible = [];
    for (const car of ordered) {
      const { pose } = car;
      body.position.set(pose.x, (circuit.elevation(pose.s) + .045) * m, pose.y);
      body.rotation.y = -pose.angle * Math.PI / 180;
      body.rotation.z = Math.atan(circuit.grade(pose.s));
      body.updateMatrix();
      field.draw(body.matrix, i++);
      projection.copy(body.position).project(camera);
      car.x = (projection.x + 1) * width / 2;
      car.y = (1 - projection.y) * height / 2;
      const distance = camera.position.distanceTo(body.position);
      car.visible = Math.abs(projection.z) < 1 && distance < labelsTo && car.x > 0 && car.x < width && car.y > 0 && car.y < height;
      car.radius = scale * height * 3 / distance * (40 / camera.fov);
    }
    for (const car of ordered) {
      const { label } = car;
      const y = car.y - Math.max(12, car.radius * .92);
      const half = car.pit ? 41 : 29;
      const show = car.visible && car.x > half && car.x < width - half && y > 22 && y < height - 12
        && !visible.some(l => Math.abs(l.x - car.x) < half + l.half && Math.abs(l.y - y) < 22)
        && !ordered.some(other => other !== car && other.visible
          && Math.abs(other.x - car.x) < half + other.radius && Math.abs(other.y - y + 10) < 11 + other.radius);
      // Avoid flashing tags when two projected labels barely fit.
      car.freeSince = show ? car.freeSince ?? now : undefined;
      label.hidden = !show || now - car.freeSince < 110;
      if (!label.hidden) {
        visible.push({ x: car.x, y, half });
        label.style.transform = "translate(" + car.x + "px," + y + "px) translate(-50%,-100%)";
      }
    }
    renderer.render(scene, camera);
  }

  let start;
  canvas.onpointerdown = e => { start = { x: e.clientX, y: e.clientY }; };
  canvas.onclick = e => {
    if (!start || Math.hypot(start.x - e.clientX, start.y - e.clientY) > 5) return;
    const rect = canvas.getBoundingClientRect();
    let hit, distance = 25;
    for (const [id, car] of cars) {
      if (!car.visible) continue;
      const d = Math.hypot(e.clientX - rect.left - car.x, e.clientY - rect.top - car.y);
      if (d < distance) {
        distance = d;
        hit = id;
      }
    }
    if (hit != null) pick(hit === follow ? null : hit);
  };
  // Nothing to draw for while the map is scrolled out of view: the loop
  // stops, and the board and fast-lane keep filling the cars' buffers.
  const seen = new IntersectionObserver(([entry]) => {
    lastFrame = undefined;
    renderer.setAnimationLoop(entry.isIntersecting ? frame : null);
  });
  seen.observe(stage);
  renderer.setAnimationLoop(frame);
  return {
    update,
    push,
    setMode,
    playIntro,
    dispose() {
      renderer.setAnimationLoop(null);
      seen.disconnect();
      observer.disconnect();
      controls.dispose();
      field?.dispose();
      for (const obj of [road, marks, grid]) {
        obj.geometry.dispose();
        obj.material.dispose();
      }
      renderer.dispose();
      stage.replaceChildren();
    },
  };
}
