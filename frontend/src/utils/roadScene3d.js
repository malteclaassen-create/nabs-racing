import * as T from "three";
import { FORMULA_PAINT } from "./formula25Model.js";
import { HALF_ROAD, makeClips, makeTrack, slotOf } from "./roadTrack3d.mjs";

// ---------------------------------------------------------------------------
// A big race of Road to F1 in 3D (pages/RoadRace3D.jsx): the circuit with its
// kerbs, stands and trees, the field in the teams' colours, rain when it rains.
//
//   lights(n)            the five on the gantry, 0 is out
//   play(cars, options)  one half of the race (makeClips in roadTrack3d.mjs)
//   camera(mode)         "chase", "tv" or "heli"
//
// `onFrame` hears every frame where everybody is. Without a clip the field
// stands on the grid; after one it slows to a stop and the camera goes round
// your car until the next.
// ---------------------------------------------------------------------------

const LOOKS = {
  dry: { sky: ["#2f6fb5", "#9cc9e6", "#ffe3b8"], fog: "#c3d5dc", grass: "#5f8a43", grass2: "#6b974b", road: "#474b52", sun: "#fff0d2", sunPower: 3.1, sky2: "#cfe4f5", ground: "#6d7a4d", ambient: 1, near: 180, far: 900 },
  wet: { sky: ["#39434f", "#66727e", "#8b969e"], fog: "#7d8992", grass: "#40593b", grass2: "#476341", road: "#4a525d", sun: "#cfdcea", sunPower: 0.9, sky2: "#aebccb", ground: "#3c4738", ambient: 1.9, near: 50, far: 430 },
};

const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// A strip along the whole lap between two distances from the middle.
function strip(track, a, b, y, colourAt, material, keep = () => true) {
  const pos = [], col = [], uv = [], c = new T.Color();
  const { pts, dir, n } = track;
  const p = (i, s) => [pts[i][0] - dir[i][1] * s, y, pts[i][1] + dir[i][0] * s];
  for (let i = 0; i < n; i++) {
    if (!keep(i)) continue;
    const j = (i + 1) % n;
    pos.push(...p(i, a), ...p(i, b), ...p(j, a), ...p(j, a), ...p(i, b), ...p(j, b));
    const v = (i % n) * track.step, w = v + track.step;
    uv.push(a, v, b, v, a, w, a, w, b, v, b, w);
    c.set(colourAt(i));
    for (let k = 0; k < 6; k++) col.push(c.r, c.g, c.b);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  geo.setAttribute("color", new T.Float32BufferAttribute(col, 3));
  geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  const mesh = new T.Mesh(geo, material);
  mesh.receiveShadow = true;
  return mesh;
}

// A little unevenness for the asphalt and the grass, `metres` wide and repeated.
// Worked out here: a browser's own gradients and noise differ, and Safari's come
// with coloured specks.
function grain(metres, strength, coarse, anisotropy) {
  const n = 256, rand = seeded(coarse), data = new Uint8Array(n * n * 4);
  const cells = Array.from({ length: coarse * coarse }, rand);
  const cell = (x, y) => cells[(((y % coarse) + coarse) % coarse) * coarse + (((x % coarse) + coarse) % coarse)];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = (x / n) * coarse, v = (y / n) * coarse, i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j;
    const soft = (cell(i, j) * (1 - f) + cell(i + 1, j) * f) * (1 - g) + (cell(i, j + 1) * (1 - f) + cell(i + 1, j + 1) * f) * g;
    const k = 255 * (1 - strength * (0.55 * rand() + 0.45 * soft));
    data.set([k, k, k, 255], (y * n + x) * 4);
  }
  const map = new T.DataTexture(data, n, n);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.repeat.set(1 / metres, 1 / metres);
  map.generateMipmaps = true;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.magFilter = T.LinearFilter;
  map.anisotropy = anisotropy;
  map.needsUpdate = true;
  return map;
}

function instances(geometry, material, places, shadow = false) {
  const mesh = new T.InstancedMesh(geometry, material, Math.max(1, places.length));
  mesh.count = places.length;
  const o = new T.Object3D();
  places.forEach(({ x, y = 0, z, turn = 0, size = [1, 1, 1], color }, i) => {
    o.position.set(x, y, z);
    o.rotation.set(0, turn, 0);
    o.scale.set(...size);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    if (color) mesh.setColorAt(i, new T.Color(color));
  });
  mesh.frustumCulled = false;
  mesh.castShadow = shadow;
  return mesh;
}

function buildWorld(scene, track, look, wet, cars, anisotropy) {
  const rand = seeded(7);
  const { pts, dir, bend, n, step } = track;
  const paint = (extra) => new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide, roughness: 0.95, ...extra });

  const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
  const ground = new T.Mesh(new T.PlaneGeometry(6000, 6000), new T.MeshStandardMaterial({ color: look.grass, roughness: 1, depthWrite: false }));
  // Under everything, whatever the depth says: over six kilometres it is not exact
  // enough, and for a frame the grass would lie on the road.
  ground.renderOrder = -1;
  ground.rotation.x = -Math.PI / 2;
  ground.position.set((Math.min(...xs) + Math.max(...xs)) / 2, -0.12, (Math.min(...zs) + Math.max(...zs)) / 2);
  ground.receiveShadow = true;
  scene.add(ground);

  // Mown in stripes beside the road, which also shows how fast it goes by.
  const turf = grain(9, 0.3, 18, anisotropy), tar = grain(5, wet ? 0.2 : 0.26, 9, anisotropy);
  const mown = (i) => (Math.floor(i / 4) % 2 ? look.grass : look.grass2);
  scene.add(strip(track, -24, -HALF_ROAD, -0.06, mown, paint({ map: turf })), strip(track, HALF_ROAD, 24, -0.06, mown, paint({ map: turf })));
  const shade = (i) => new T.Color(look.road).offsetHSL(0, 0, (((i * 7919) % 13) / 13 - 0.5) * 0.012);
  scene.add(strip(track, -HALF_ROAD, HALF_ROAD, 0, shade, paint(wet ? { map: tar, roughness: 0.3, envMapIntensity: 1.6 } : { map: tar, roughness: 0.9 })));
  // The darker line where everybody drives.
  const rubber = new T.MeshBasicMaterial({ color: 0x0c0e12, transparent: true, opacity: wet ? 0.12 : 0.2, depthWrite: false, side: T.DoubleSide });
  const groove = strip(track, -2.2, 2.2, 0.012, () => "#000", rubber);
  scene.add(groove);
  const flat = new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide, roughness: 0.6 });
  scene.add(strip(track, -HALF_ROAD, -HALF_ROAD + 0.22, 0.018, () => "#f3f5f7", flat), strip(track, HALF_ROAD - 0.22, HALF_ROAD, 0.018, () => "#f3f5f7", flat));
  const corner = (i) => {
    for (let k = -3; k <= 3; k++) if (Math.abs(bend[(i + k + n) % n]) > 1 / 190) return true;
    return false;
  };
  const kerb = (i) => (i % 2 ? "#d8262e" : "#f3f5f7");
  scene.add(strip(track, -HALF_ROAD - 1.1, -HALF_ROAD, 0.03, kerb, flat, corner), strip(track, HALF_ROAD, HALF_ROAD + 1.1, 0.03, kerb, flat, corner));

  // Nothing may stand on another piece of the road.
  const clear = (x, z, r) => pts.every((p) => (p[0] - x) ** 2 + (p[1] - z) ** 2 > r * r);
  const beside = (i, s) => ({ x: pts[i][0] - dir[i][1] * s, z: pts[i][1] + dir[i][0] * s, turn: -Math.atan2(dir[i][1], dir[i][0]) });

  const wall = [], board = [], fence = [];
  const colours = ["#f7aec4", "#141a2c", "#f3f5f7", "#d8262e", "#1f5fbf", "#f2b134"];
  for (let i = 0; i < n; i += 2) {
    for (const s of [-19, 19]) {
      const p = beside(i, s);
      // On the inside of a tight corner there is no room for a wall.
      if (1 - bend[i] * s < 0.4 || !clear(p.x, p.z, 18.4)) continue;
      const k = Math.floor(i / 6);
      // Boards on the way into a corner and along the start, a plain wall else.
      const ad = corner(i) || i < 60 || i > n - 60;
      (ad ? board : wall).push({ ...p, y: 0.55, size: [step * 2.15, 1.1, 0.35], color: ad ? colours[(k + (s > 0 ? 2 : 0)) % colours.length] : "#c9ced4" });
      if (i % 4 === 0) fence.push({ ...p, y: 2, size: [0.1, 3.2, 0.1] });
    }
  }
  const box = new T.BoxGeometry(1, 1, 1);
  const matt = new T.MeshStandardMaterial({ roughness: 0.75 });
  scene.add(instances(box, matt, wall, true), instances(box, matt, board, true), instances(box, new T.MeshStandardMaterial({ color: 0x8d97a3 }), fence));

  // Stands along the start and at some of the corners, with people in them.
  const seats = [], people = [], roofs = [], posts = [];
  const crowd = [...new Set(cars.map((c) => c.paint)), "#f3f5f7", "#20242e", "#f7aec4", "#d6b48c"];
  const stand = (at, s) => {
    const mid = beside((at + n) % n, s * 34);
    if (!clear(mid.x, mid.z, 27)) return;
    const d = dir[(at + n) % n], out = [-d[1] * s, d[0] * s];
    for (let r = 0; r < 7; r++) {
      const x = mid.x + out[0] * (r * 1.7 - 5), z = mid.z + out[1] * (r * 1.7 - 5);
      seats.push({ x, z, y: 0.8 + r * 0.55, turn: mid.turn, size: [46, 1.6 + r * 1.1, 1.7], color: r % 2 ? "#8b95a3" : "#7a8593" });
      for (let k = 0; k < 40; k++) {
        if (rand() < 0.16) continue;
        const a = (k - 19.5) * 1.12 + rand() * 0.4;
        people.push({ x: x + d[0] * a, z: z + d[1] * a, y: 2.1 + r * 1.1, turn: rand() * 3, size: [0.55, 0.95 + rand() * 0.3, 0.45], color: crowd[Math.floor(rand() * crowd.length)] });
      }
    }
    roofs.push({ x: mid.x + out[0] * 1.5, z: mid.z + out[1] * 1.5, y: 13, turn: mid.turn, size: [48, 0.4, 15], color: "#e8ecf0" });
    for (const a of [-22, 0, 22]) posts.push({ x: mid.x + out[0] * 7.5 + d[0] * a, z: mid.z + out[1] * 7.5 + d[1] * a, y: 6.5, size: [0.5, 13, 0.5], color: "#59636f" });
  };
  for (const at of [-26, -13, 0, 13, 26, 39]) stand(at, -1), stand(at, 1);
  for (let i = 60; i < n - 60; i += 46) if (corner(i)) stand(i, bend[i] > 0 ? -1 : 1);
  scene.add(instances(box, matt, seats, true), instances(box, matt, people), instances(box, matt, roofs, true), instances(box, matt, posts, true));

  const trunks = [], crowns = [];
  const greens = wet ? ["#2f4a33", "#35523a", "#2a432f"] : ["#3f7038", "#4d8040", "#356232", "#6b8d3d"];
  for (let i = 0; i < n; i += 2) {
    for (const s of [-1, 1]) {
      const p = beside(i, s * (44 + rand() * 90));
      if (rand() < 0.35 || !clear(p.x, p.z, 38)) continue;
      const h = 6 + rand() * 8;
      trunks.push({ x: p.x, z: p.z, y: h * 0.2, size: [0.7, h * 0.4, 0.7], color: "#5c4632" });
      crowns.push({ x: p.x, z: p.z, y: h * 0.68, turn: rand() * 6, size: [h * 0.32, h * 0.44, h * 0.32], color: greens[Math.floor(rand() * greens.length)] });
    }
  }
  scene.add(instances(box, matt, trunks), instances(new T.IcosahedronGeometry(1, 1), new T.MeshStandardMaterial({ roughness: 1, flatShading: true }), crowns, true));

  // The line, the boxes of the grid, and the gantry with the lights.
  const lineMat = new T.MeshBasicMaterial({ color: 0xffffff, polygonOffset: true, polygonOffsetFactor: -2 });
  const marks = [];
  for (let r = 0; r < 3; r++) for (let k = 0; k < 14; k++) {
    const p = track.at(r * 0.9, k - 6.5);
    marks.push({ x: p.x, z: p.z, y: 0.02, turn: -Math.atan2(p.dz, p.dx), size: [0.9, 0.01, 1], color: (r + k) % 2 ? "#12151b" : "#f6f7f8" });
  }
  cars.forEach((_, i) => {
    const side = i % 2 ? 3 : -3;
    const front = track.at(-8 * i - 2, side);
    marks.push({ x: front.x, z: front.z, y: 0.02, turn: -Math.atan2(front.dz, front.dx), size: [0.18, 0.01, 2.8], color: "#f6f7f8" });
  });
  scene.add(instances(box, lineMat, marks));

  const g = track.at(14);
  const gantry = new T.Group();
  gantry.position.set(g.x, 0, g.z);
  gantry.rotation.y = -Math.atan2(g.dz, g.dx);
  const dark = new T.MeshStandardMaterial({ color: 0x1a2130, roughness: 0.5 });
  const add = (size, at, m = dark) => {
    const mesh = new T.Mesh(new T.BoxGeometry(...size), m);
    mesh.position.set(...at);
    mesh.castShadow = true;
    gantry.add(mesh);
  };
  add([1, 8.6, 1], [0, 4.3, -10.5]);
  add([1, 8.6, 1], [0, 4.3, 10.5]);
  add([1.4, 1.7, 22], [0, 8.2, 0]);
  add([0.15, 0.25, 22], [-0.75, 7.45, 0], new T.MeshBasicMaterial({ color: 0xf7aec4 }));
  const bulbs = Array.from({ length: 5 }, (_, i) => {
    add([0.5, 1.5, 1.5], [-0.6, 6.3, (i - 2) * 1.9]);
    const b = new T.Mesh(new T.CircleGeometry(0.55, 20), new T.MeshBasicMaterial({ color: 0x2a0d12 }));
    b.position.set(-0.87, 6.3, (i - 2) * 1.9);
    b.rotation.y = -Math.PI / 2;
    gantry.add(b);
    return b;
  });
  scene.add(gantry);
  return { bulbs };
}

function buildSky(scene, look) {
  const mat = new T.ShaderMaterial({
    side: T.BackSide, depthWrite: false, fog: false,
    uniforms: { a: { value: new T.Color(look.sky[0]) }, b: { value: new T.Color(look.sky[1]) }, c: { value: new T.Color(look.sky[2]) } },
    vertexShader: "varying vec3 v; void main(){ v = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
    fragmentShader: "varying vec3 v; uniform vec3 a,b,c; void main(){ float h = max(0.0, normalize(v).y); vec3 k = mix(c, b, smoothstep(0.0, 0.16, h)); gl_FragColor = vec4(mix(k, a, smoothstep(0.12, 0.7, h)), 1.0);\n#include <colorspace_fragment>\n}",
  });
  const sky = new T.Mesh(new T.SphereGeometry(1800, 24, 16), mat);
  sky.frustumCulled = false;
  sky.renderOrder = -2;
  scene.add(sky);
  return sky;
}

// The whole field in one draw call per material of the model.
function buildField(scene, template, cars) {
  const parts = [];
  const batch = (geometry, material, local) => {
    const mesh = new T.InstancedMesh(geometry, material, cars.length);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    scene.add(mesh);
    parts.push({ mesh, local });
    return mesh;
  };
  template.updateMatrixWorld(true);
  template.traverse((o) => {
    if (!o.isMesh) return;
    const material = o.material.clone();
    // The model's metal wants surroundings to mirror, and here are none.
    material.metalness = Math.min(material.metalness, 0.25);
    const painted = o.material.name === FORMULA_PAINT;
    if (painted) material.color.set(0xffffff);
    const mesh = batch(o.geometry, material, o.matrixWorld);
    if (painted) cars.forEach((c, i) => mesh.setColorAt(i, new T.Color(c.paint)));
  });
  const m = new T.Matrix4();
  return (i, matrix) => {
    for (const { mesh, local } of parts) {
      mesh.setMatrixAt(i, m.multiplyMatrices(matrix, local));
      mesh.instanceMatrix.needsUpdate = true;
    }
  };
}

function nameTag(car) {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 64;
  const g = canvas.getContext("2d");
  const text = car.me ? "You" : car.name;
  g.font = "800 34px Archivo, Inter, system-ui, sans-serif";
  const w = Math.min(312, g.measureText(text).width + 44);
  const x = (320 - w) / 2;
  g.fillStyle = car.me ? "#ffffff" : car.rival ? "#ffd24a" : "rgba(10,15,28,.82)";
  g.beginPath();
  g.roundRect(x, 6, w, 50, 12);
  g.fill();
  g.fillStyle = car.paint;
  g.fillRect(x + 12, 18, 7, 26);
  g.fillStyle = car.me || car.rival ? "#0b1220" : "#ffffff";
  g.fillText(text, x + 28, 43, w - 38);
  const map = new T.CanvasTexture(canvas);
  map.anisotropy = 4;
  map.colorSpace = T.SRGBColorSpace;
  const tag = new T.Sprite(new T.SpriteMaterial({ map, transparent: true, depthWrite: false, fog: false }));
  tag.scale.set(5, 1, 1);
  return tag;
}

function buildRain(scene, rand) {
  const N = 1400;
  const at = Array.from({ length: N }, () => [rand() * 60 - 30, rand() * 24, rand() * 60 - 30]);
  const geo = new T.BufferGeometry();
  const pos = new Float32Array(N * 6);
  geo.setAttribute("position", new T.BufferAttribute(pos, 3));
  const rain = new T.LineSegments(geo, new T.LineBasicMaterial({ color: 0xdfeaf5, transparent: true, opacity: 0.34, fog: false }));
  rain.frustumCulled = false;
  scene.add(rain);
  const mod = (x, m) => ((x % m) + m) % m;
  // The drops stay where they are in the world, so the camera drives through them.
  return (camera, t, vx, vz) => {
    const c = camera.position;
    at.forEach(([x, y, z], i) => {
      const px = c.x + mod(x - c.x, 60) - 30, pz = c.z + mod(z - c.z, 60) - 30, py = mod(y - t * 26, 24) - 4 + c.y - 6;
      pos.set([px, py, pz, px - vx * 0.012, py + 0.75, pz - vz * 0.012], i * 6);
    });
    geo.attributes.position.needsUpdate = true;
  };
}

// Puffs behind the wheels: spray in the wet, smoke off a car that is out.
function buildPuffs(scene, count, color, opacity) {
  // White all over and only the edge fades: see grain() for why it is no canvas.
  const n = 64, data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const k = Math.max(0, 1 - Math.hypot(x - 31.5, y - 31.5) / 31.5);
    data.set([255, 255, 255, 255 * k * k * (3 - 2 * k)], (y * n + x) * 4);
  }
  const map = new T.DataTexture(data, n, n);
  map.magFilter = map.minFilter = T.LinearFilter;
  map.needsUpdate = true;
  const list = Array.from({ length: count }, () => {
    const s = new T.Sprite(new T.SpriteMaterial({ map, color, transparent: true, opacity: 0, depthWrite: false }));
    s.userData.life = 0;
    s.visible = false;
    scene.add(s);
    return s;
  });
  let next = 0;
  return {
    puff(x, y, z, size, life) {
      const s = list[next++ % count];
      s.position.set(x, y, z);
      Object.assign(s.userData, { life, full: life, size });
      s.visible = true;
    },
    step(dt) {
      for (const s of list) {
        if (!s.visible) continue;
        s.userData.life -= dt;
        const k = s.userData.life / s.userData.full;
        s.visible = k > 0;
        s.material.opacity = opacity * Math.max(0, k);
        s.scale.setScalar(s.userData.size * (1 + (1 - k) * 2.4));
        s.position.y += dt * 1.1;
      }
    },
  };
}

export function createRoadScene(stage, { path, wet, cars, template, onFrame, onCut, onLost }) {
  const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  let ratio = Math.min(window.devicePixelRatio || 1, 2.25);
  renderer.setPixelRatio(ratio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = wet ? 0.95 : 1.05;
  renderer.domElement.style.cssText = "display:block;width:100%;height:100%";
  stage.appendChild(renderer.domElement);

  const look = LOOKS[wet ? "wet" : "dry"];
  const track = makeTrack(path, wet);
  const scene = new T.Scene();
  scene.fog = new T.Fog(look.fog, look.near, look.far);
  const camera = new T.PerspectiveCamera(50, 1, 0.3, 2500);
  // The sky is what the paint and a wet road mirror.
  const surroundings = new T.Scene();
  buildSky(surroundings, look);
  const mirror = new T.PMREMGenerator(renderer);
  const reflected = mirror.fromScene(surroundings, 0, 1, 3000);
  mirror.dispose();
  scene.environment = reflected.texture;
  scene.environmentIntensity = wet ? 0.7 : 0.55;
  const sky = buildSky(scene, look);
  scene.add(new T.HemisphereLight(look.sky2, look.ground, look.ambient));
  const sun = new T.DirectionalLight(look.sun, look.sunPower);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 10, far: 260 });
  sun.shadow.normalBias = 0.05;
  scene.add(sun, sun.target);

  const { bulbs } = buildWorld(scene, track, look, wet, cars, Math.min(8, renderer.capabilities.getMaxAnisotropy()));
  const draw = buildField(scene, template, cars);
  const tags = cars.map((c) => {
    const t = nameTag(c);
    scene.add(t);
    return t;
  });
  const rain = wet ? buildRain(scene, seeded(3)) : null;
  const spray = wet ? buildPuffs(scene, 220, 0xdbe5ee, 0.3) : null;
  const smoke = buildPuffs(scene, 40, 0x6f757d, 0.6);

  let mode = "chase";
  // The grid, for as long as nothing has begun.
  const grid = cars.map((_, i) => ({ d: -5 - 8 * i, side: slotOf(i), v: 0, slide: 0, place: i + 1, stopped: false, since: 0 }));
  let clip = null, queue = [], half = 0, pause = 0;
  let t = 0, rate = 0, playing = false, held = 0, onDone = null;
  const me = cars.findIndex((c) => c.me);
  const poses = cars.map((_, i) => ({ d: null, side: slotOf(i), yaw: 0, roll: 0, v: 0, obj: new T.Object3D() }));
  const eye = new T.Vector3(), gaze = new T.Vector3();
  let cut = true, lift = 0;
  let tvAt = null;

  const chasePoint = (d, side, back, up, out) => {
    const p = track.at(d - back, side);
    return out.set(p.x, up, p.z);
  };
  const a = new T.Vector3(), b = new T.Vector3();
  function aim(dt, time) {
    const p = poses[me], o = p.obj.position;
    let fov = 50, soft = 9;
    // On a phone held upright there is little to the sides: open it up.
    const tall = Math.max(0, 1.5 - camera.aspect);
    if (held > 0) {
      const turn = -p.yaw + Math.PI + 0.5 + held * 0.16;
      a.set(o.x + Math.cos(turn) * 8.5, 2.5, o.z + Math.sin(turn) * 8.5);
      b.set(o.x, 0.7, o.z);
      soft = 2.2;
    } else if (clip?.duel && mode === "chase") {
      // Close to the two of them: from behind for the one who attacks, and for
      // the other one looking back at what is coming.
      const { by, on } = clip.duel;
      const mine = me === by, x = poses[by], y = poses[on];
      const mean = (x.d + y.d) / 2, side = (x.side + y.side) / 2;
      const from = mine ? Math.min(x.d, y.d) - 9.5 : Math.max(x.d, y.d) + 13.5;
      chasePoint(from, side * 0.5 + (mine ? 0 : side > 0 ? -1.5 : 1.5), 0, mine ? 3.5 : 3.2, a);
      chasePoint(mean, side * 0.8, mine ? -5 : 2, 0.7, b);
      fov = 54;
      soft = 13;
    } else if (mode === "heli") {
      chasePoint(p.d, 0, 34, 30, a);
      chasePoint(p.d, 0, -14, 0, b);
      soft = 4;
    } else if (mode === "tv") {
      // A tower every 190 metres; the picture cuts when the car has gone by.
      const k = Math.floor((p.d + 60) / 190);
      if (k !== tvAt) {
        tvAt = k;
        cut = true;
      }
      const at = track.at(k * 190 + 60, k % 2 ? 15.5 : -15.5);
      a.set(at.x, 4.6, at.z);
      b.set(o.x, 0.8, o.z);
      fov = T.MathUtils.clamp((2 * Math.atan(11 / a.distanceTo(b)) * 180) / Math.PI, 11, 58);
      soft = 60;
    } else if (!clip) {
      // On the grid your car stands above the button, the field before it.
      chasePoint(p.d, 0, 12, 4.4, a);
      chasePoint(p.d, p.side * 0.5, -5, -1.6, b);
    } else {
      // Over the car behind, not through it.
      const behind = poses.some((c, i) => i !== me && p.d - c.d > 3 && p.d - c.d < 15 && Math.abs(c.side - p.side) < 2.6);
      lift += ((behind ? 1.3 : 0) - lift) * (1 - Math.exp(-dt * 4));
      chasePoint(p.d, p.side * 0.75, 8.6 + p.v * 0.022, 2.9 + lift, a);
      chasePoint(p.d, p.side * 0.6, -13, 0.9, b);
      fov = 50 + p.v * 0.22;
      soft = 11;
    }
    const k = cut ? 1 : 1 - Math.exp(-dt * soft);
    eye.lerp(a, k);
    gaze.lerp(b, cut ? 1 : 1 - Math.exp(-dt * soft * 1.3));
    camera.position.copy(eye);
    if (mode === "chase" && !held) camera.position.y += Math.sin(time * 61) * p.v * 0.00022;
    camera.fov += (fov + tall * 14 - camera.fov) * (cut ? 1 : 1 - Math.exp(-dt * 5));
    camera.updateProjectionMatrix();
    camera.lookAt(gaze);
    cut = false;
  }

  const fresh = () => {
    poses.forEach((p) => (p.d = null));
    cut = true;
    tvAt = null;
  };
  const curtain = () => {
    pause = 0.4;
    onCut?.(queue[0].title || "Halfway");
  };
  const next = () => {
    clip = queue.shift()();
    t = 0;
    held = 0;
    playing = true;
    if (half || clip.title) fresh();
  };
  let raf = 0, last = performance.now(), slow = 0, told = 0;
  function frame(ms) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0, (ms - last) / 1000));
    // A device that cannot keep up gets fewer pixels, then no shadows.
    // Thirty pictures a second is no reason: phones that save power, and pages
    // inside another one, are held at that however easy the picture is.
    slow = slow * 0.98 + (ms - last > 45 ? 0.02 : 0);
    last = ms;
    if (slow > 0.6) {
      slow = 0;
      if (ratio > 1.3) renderer.setPixelRatio((ratio = Math.max(1.25, ratio * 0.8)));
      else sun.castShadow = false;
    }
    if (pause > 0) {
      // Behind the curtain: the next clip is worked out where nobody sees it.
      pause -= dt;
      if (pause <= 0) next();
    } else if (playing) {
      // Slow motion at the end of a half, and then the picture stands.
      const left = clip.seconds - t;
      rate = queue.length ? 1 : Math.min(1, Math.max(0.12, left / 0.5));
      t += dt * rate;
      if (queue.length && left < 0.3) curtain();
      else if (t >= clip.seconds) {
        playing = false;
        held = 0.001;
        onDone?.();
      }
    } else if (held) held += dt;
    const now = clip ? clip.at(t) : grid;
    now.forEach((c, i) => {
      const p = poses[i];
      const fresh = p.d == null;
      const { d, side, v } = c;
      Object.assign(p, { d, side, v });
      const at = track.at(d, p.side);
      const drift = v > 4 ? T.MathUtils.clamp(Math.atan2(c.slide, v), -0.05, 0.05) : 0;
      p.yaw = Math.atan2(at.dz, at.dx) + drift + (c.stopped ? T.MathUtils.clamp((p.side - 8) / 3, 0, 1) : 0);
      p.roll += (T.MathUtils.clamp(track.bendAt(d) * p.v * p.v * 0.0011, -0.05, 0.05) - p.roll) * (fresh ? 1 : 0.1);
      p.obj.position.set(at.x, 0.01, at.z);
      p.obj.rotation.set(-p.roll, -p.yaw, 0, "YXZ");
      p.obj.updateMatrix();
      draw(i, p.obj.matrix);
      const far = camera.position.distanceTo(p.obj.position);
      const tag = tags[i];
      // Only who you are racing, or the names hide the cars.
      const close = i === me ? mode !== "chase" || held > 0 : cars[i].rival || Math.abs(c.place - now[me].place) < 2.5;
      tag.visible = close && !c.stopped && far < 110 && far > 13;
      tag.position.set(at.x, 2.1 + far * 0.012, at.z);
      const size = T.MathUtils.clamp(far * 0.12, 2.6, 8);
      tag.scale.set(size, size / 5, 1);
      if (spray && playing && p.v > 15 && far < 130 && Math.random() < 0.5) spray.puff(at.x - at.dx * 3 + (Math.random() - 0.5) * 1.6, 0.6, at.z - at.dz * 3 + (Math.random() - 0.5) * 1.6, 1 + p.v * 0.016, 0.55);
      if (c.stopped && playing && Math.random() < 0.3) smoke.puff(at.x, 0.9, at.z, 1.1, 1.3);
    });
    spray?.step(dt);
    smoke.step(dt);
    aim(dt, ms / 1000);
    const o = poses[me].obj.position;
    sun.position.set(o.x + 70, 95, o.z - 55);
    sun.target.position.copy(o);
    sky.position.copy(camera.position);
    const h = poses[me].yaw;
    rain?.(camera, ms / 1000, Math.cos(h) * poses[me].v, Math.sin(h) * poses[me].v);
    renderer.render(scene, camera);
    if (ms - told > 100) {
      told = ms;
      onFrame?.({ now, t, playing, half, kmh: Math.round(poses[me].v * 3.6), line: !!clip && poses[me].d >= clip.line, said: clip?.duel && t >= clip.saidAt ? clip.said : null });
    }
  }

  const size = () => {
    const w = stage.clientWidth || 1, h = stage.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const watch = new ResizeObserver(size);
  watch.observe(stage);
  size();
  const lost = (e) => {
    e.preventDefault();
    onLost?.();
  };
  renderer.domElement.addEventListener("webglcontextlost", lost);
  raf = requestAnimationFrame(frame);

  const api = {
    lights(n) {
      bulbs.forEach((x, i) => x.material.color.set(i < n ? 0xff1f30 : 0x2a0d12));
    },
    play(list, options, done) {
      queue = makeClips(track, list, options);
      half = options.half;
      onDone = done;
      // Off the grid it simply goes on; later it is a cut to somewhere else.
      if (half || !options.start) curtain();
      else next();
    },
    skip() {
      if (!playing && pause <= 0) return;
      pause = 0;
      while (queue.length) next();
      fresh();
      t = clip.seconds - 0.01;
    },
    camera(to) {
      mode = to;
      cut = true;
      tvAt = null;
    },
    dispose() {
      cancelAnimationFrame(raf);
      watch.disconnect();
      renderer.domElement.removeEventListener("webglcontextlost", lost);
      scene.traverse((o) => {
        // The car's own shapes belong to the shared model.
        if (o.material) {
          o.material.map?.dispose();
          o.material.dispose();
        }
        if (o.geometry && !o.isSprite && !o.material?.name) o.geometry.dispose();
      });
      reflected.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
  return api;
}
