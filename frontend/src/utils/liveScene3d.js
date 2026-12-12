import * as T from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { makeCircuit, interpolate, updateMotion, roadCentre, driverSample, chaseView } from "./liveCircuit.mjs";
import { PLAYOUT_AWAY_MS, notePlayout, stepPlayout, holdPlayout } from "./livePlayout.mjs";
import { FORMULA_PAINT } from "./formula25Model.js";
export { loadFormula25 } from "./formula25Model.js";

// The 3D view of the live map (components/LiveTrack3D.jsx). The cars come from
// the same two sources as the 2D map: the board (every 700ms) says WHICH cars
// are out, the position fast-lane (~5 a second, `push`) WHERE they are, and
// both are played back on the server's clock through the 2D map's own
// playback delay (livePlayout.mjs). The board's position only moves a car the
// fast-lane has not mentioned for FAST_LANE_HOLD_MS, as in the 2D map.
const FAST_LANE_HOLD_MS = 8000;
// A stylised outline has no scale of its own: a lap of about this many metres.
const SCHEMATIC_LAP_M = 5000;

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

// The same left/right polylines as the telemetry viewer, in world metres.
// A plain 14 m ribbon is the fallback for a line without measured edges.
function buildRoad(circuit, road) {
  const vertices = [], colors = [];
  const m = circuit.metre;
  function lane(edges, pit = false) {
    const n = edges?.left.length ?? Math.ceil(circuit.length / (4 * m));
    const sections = [];
    for (let i = 0; i < n; i++) {
      const a = edges ? circuit.project(...edges.left[i]) : circuit.lane(i/n, -7*m);
      const b = edges ? circuit.project(...edges.right[i]) : circuit.lane(i/n, 7*m);
      const width = Math.hypot(b.x-a.x, b.y-a.y) || m;
      const dx = (b.x-a.x) / width, dy = (b.y-a.y) / width;
      const edge = (p, metres, lift = 0) => [p.x + metres*m*dx, (lift - (pit ? .03 : 0))*m, p.y + metres*m*dy];
      sections.push([
        edge(a,-3,-.08), edge(a,-.75), edge(a,0), edge(a,.16),
        edge(b,-.16), edge(b,0), edge(b,.75), edge(b,3,-.08),
      ]);
    }
    const palette = [0x21384a, 0x374963, 0xe7edf5, pit ? 0x414f64 : 0x536076, 0xe7edf5, 0x374963, 0x21384a].map(tint);
    for (let i = 0; i < (pit ? n-1 : n); i++) {
      const a = sections[i], b = sections[(i+1)%n];
      palette.forEach((c,j) => {
        vertices.push(...a[j], ...b[j], ...a[j+1], ...a[j+1], ...b[j], ...b[j+1]);
        for (let k=0; k<6; k++) colors.push(c.r,c.g,c.b);
      });
    }
  }
  lane(road?.track);
  if (road?.pit) lane(road.pit, true);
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

export function createScene(stage, template, line, outline, pick, edges, onLost = null) {
  const centre = edges ? roadCentre(edges.track) : line;
  // The uncalibrated SVG is for lap-progress demos and estimated positions.
  const circuit = centre ? makeCircuit(centre) : makeCircuit(outlinePoints(outline), SCHEMATIC_LAP_M);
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
  const fog = new T.Fog(tint(0x152338), 60*m, 190*m);
  const grid = new T.GridHelper(900, 120, 0x729bd0, 0x729bd0);
  grid.position.y = -.65;
  grid.material.transparent = true;
  grid.material.opacity = .075;
  const key = new T.DirectionalLight(0xfff6f1, 2.45);
  key.position.set(3, 7, 3);
  const rim = new T.DirectionalLight(0xb7d4ff, 3);
  rim.position.set(-1, 2, -4);
  scene.add(grid, road, key, rim, new T.HemisphereLight(0xfffaff, 0x8292bb, 1.65));

  let width, height, follow = null;
  let cars = new Map(), ordered = [], field;
  const playout = { frames: [], target: null, lag: null };
  let newest = null; // the newest reading of the whole field, server time
  const hasWorld = !!centre;
  let chaseAngle, lastFrame;
  const cameraTarget = new T.Vector3();
  function reset() {
    follow = null;
    controls.enabled = true;
    canvas.style.cursor = "grab";
    scene.fog = null;
    grid.visible = true;
    camera.near = .05; camera.far = 1600;
    camera.updateProjectionMatrix();
    controls.target.set(0, 0, 0);
    // Keep the long axis in the long side of the viewport, including phones.
    const side = circuit.portrait === (width >= height);
    camera.position.set(side ? 1 : .09, 1.34, side ? -.12 : 1).normalize();
    camera.lookAt(controls.target);
    camera.updateMatrixWorld();
    const p = new T.Vector3();
    const tan = Math.tan(camera.fov * Math.PI / 360);
    let distance = 1;
    for (const point of circuit.points) {
      p.set(point.x, 0, point.y).applyMatrix4(camera.matrixWorldInverse);
      distance = Math.max(distance, p.z + 1 + Math.max(
        (Math.abs(p.x) + 5) / (tan * camera.aspect * .94),
        (Math.abs(p.y) + 5) / (tan * .79)
      ));
    }
    controls.maxDistance = distance * 1.65;
    camera.position.setLength(distance);
    controls.update();
  }
  function resize() {
    width = Math.max(stage.clientWidth, 1);
    height = Math.max(stage.clientHeight, 1);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    canvas.style.width = canvas.style.height = "100%";
    if (!follow) reset();
  }
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(stage);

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
    const want = selected != null && cars.has(selected) ? selected : null;
    if (want === follow) return;
    if (want == null) return reset();
    follow = want;
    controls.enabled = false;
    chaseAngle = null;
    canvas.style.cursor = "pointer";
    camera.near = .25*m;
    camera.far = 195*m;
    camera.updateProjectionMatrix();
    scene.fog = fog;
    grid.visible = false;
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

  const body = new T.Object3D();
  const projection = new T.Vector3();
  // Lite graphics and reduced motion show each car where it was last seen.
  const instant = () => document.documentElement.classList.contains("fx-lite")
    || !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  function frame(now) {
    const gap = now - (lastFrame ?? now);
    const dt = Math.min(64, Math.max(0, gap));
    lastFrame = now;
    stepPlayout(playout, dt);
    holdPlayout(playout, now, newest);
    const time = playout.lag == null || instant() ? Infinity : now - playout.lag;
    for (const car of ordered) car.pose = interpolate(car.motion, time, circuit);
    const target = cars.get(follow)?.pose;
    if (target) {
      const centre = chaseView(target, circuit);
      const a = centre.angle * Math.PI / 180;
      // Damp the yaw, taking the short way round across ±180°.
      if (chaseAngle == null || gap > 350) chaseAngle = a;
      const delta = Math.atan2(Math.sin(a - chaseAngle), Math.cos(a - chaseAngle));
      chaseAngle += delta * (1 - Math.exp(-dt / 85));
      const dx = Math.cos(chaseAngle), dz = Math.sin(chaseAngle);
      const rear = Math.max(18, 15 / camera.aspect);
      camera.position.set(centre.x - dx*rear*m, 7.3*m, centre.y - dz*rear*m);
      cameraTarget.set(centre.x + dx*3*m, .38*m, centre.y + dz*3*m);
      camera.lookAt(cameraTarget);
    } else controls.update();
    camera.updateMatrixWorld();
    // True GLB dimensions in chase view. Only the overview needs map icons.
    const scale = target ? m : T.MathUtils.clamp(Math.sqrt(controls.getDistance() / 120), .65, 1.25);
    body.scale.setScalar(scale);
    let i = 0;
    const visible = [];
    for (const car of ordered) {
      const { pose } = car;
      body.position.set(pose.x, .045*m, pose.y);
      body.rotation.y = -pose.angle * Math.PI / 180;
      body.updateMatrix();
      field.draw(body.matrix, i++);
      projection.copy(body.position).project(camera);
      car.x = (projection.x + 1) * width / 2;
      car.y = (1 - projection.y) * height / 2;
      car.visible = Math.abs(projection.z) < 1 && (!target || camera.position.distanceTo(body.position) < 85*m) && car.x > 0 && car.x < width && car.y > 0 && car.y < height;
      car.radius = scale * height * 3 / camera.position.distanceTo(body.position);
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
    dispose() {
      renderer.setAnimationLoop(null);
      seen.disconnect();
      observer.disconnect();
      controls.dispose();
      field?.dispose();
      for (const obj of [road, grid]) {
        obj.geometry.dispose();
        obj.material.dispose();
      }
      renderer.dispose();
      stage.replaceChildren();
    },
  };
}
