// The arithmetic behind the race pictures of Road to F1 (RoadRace.jsx).

// The kart track; every other circuit comes from the server.
export const KART_TRACK = {
  box: "0 0 100 70",
  path: "M40,64 L14,64 L8,60 L7,52 L12,46 L24,44 L29,39 L27,32 L16,27 L10,20 L13,11 L24,7 L38,9 L45,17 L46,30 L52,37 L60,35 L63,25 L61,13 L68,6 L82,7 L92,15 L93,28 L86,36 L76,40 L74,47 L82,52 L91,55 L92,62 L84,65 L62,64 Z",
};

// An outline as a function: how far round the lap (1 = once) -> [x, y].
export function lapOf(path) {
  const pts = [...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  pts.push(pts[0]);
  const at = [0];
  for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = at.at(-1);
  return (lap) => {
    const s = (((lap % 1) + 1) % 1) * total;
    let lo = 0;
    let hi = at.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (at[mid] <= s) lo = mid;
      else hi = mid;
    }
    const f = (s - at[lo]) / (at[hi] - at[lo] || 1);
    return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * f, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * f];
  };
}

export const LAPS = 3;
const GAP = 0.021; // of a lap, between one place and the next
const ease = (x) => x * x * (3 - 2 * x);
const part = (x, a, b) => ease(Math.min(1, Math.max(0, (x - a) / (b - a))));
const dice = (i, k) => {
  const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

// The whole race at `t` (0 to 1): each car's place as a number with decimals,
// how far it is, and whether it has stopped. A race has two halves: from the
// grid (the order of `cars`) to `mid`, and from there to `end`, which is not
// known yet while there is still something to decide.
export function raceAt(cars, t) {
  return cars.map((car, i) => {
    const mid = car.mid ?? i + 1;
    const from = dice(i, 1) * 0.1;
    const quit = car.out ? 0.54 + dice(i, 4) * 0.36 : 2;
    const stopped = t >= quit;
    // One that will not finish keeps its place until it stops, and from then on
    // its clock stands still: it must not slide back to where it is classified.
    const at = Math.min(t, quit);
    const wobble = Math.sin(at * Math.PI) * Math.sin(at * (9 + dice(i, 3) * 8) + i) * 0.5 * Math.abs(Math.cos(at * Math.PI));
    const place = i + 1 + (mid - i - 1) * part(at, 0.03 + from, 0.38 + from)
      + (car.out || car.end == null ? 0 : (car.end - mid) * part(at, 0.52 + from, 0.87 + from)) + wobble;
    // The field is bunched up at the start and strung out later.
    const lap = LAPS * at * (0.985 + 0.015 * part(at, 0, 0.2)) - (place - 1) * GAP * (0.45 + 0.55 * part(at, 0, 0.35));
    return { place: stopped ? 100 + car.end : place, lap, stopped };
  });
}

// Indices of the cars, leader first.
export const orderOf = (now) => now.map((_, i) => i).sort((a, b) => now[a].place - now[b].place);

// The part of the order that fits, with your own car in it.
export function windowOf(order, me, size) {
  const at = Math.max(0, Math.min(order.length - size, order.indexOf(me) - Math.floor(size / 2)));
  return order.slice(at, at + size).map((i, k) => ({ i, rank: at + k + 1 }));
}

const PAINT = ["#e4572e", "#2e86de", "#26a269", "#f2b134", "#8e5bd0", "#18a8a8", "#d6457f", "#8a94a6"];
// Formula 1 teams have a colour, the junior ones get one by their name.
export function paintOf({ color, team }) {
  if (color) return color;
  let n = 0;
  for (const ch of team || "") n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return PAINT[n % PAINT.length];
}

// --- logos and trophies

// Small copies of the logos the league already uses (public/teams/f1).
const LOGOS = {
  Mercedes: "mercedes", Ferrari: "ferrari", "Red Bull": "redbull", McLaren: "mclaren", "Racing Bulls": "racingbulls", Alpine: "alpine",
  Haas: "haas", Audi: "audi", Williams: "williams", "Aston Martin": "aston", Cadillac: "cadillac",
  Prema: "prema", ART: "art", Campos: "campos", DAMS: "dams", Rodin: "rodin", "MP Motorsport": "mp", "Van Amersfoort": "vanamersfoort", Trident: "trident",
};
// "Prema F3" is Prema.
export function logoOf(team) {
  const id = LOGOS[(team || "").replace(/ F[34]$/, "")];
  return id ? `/teams/f1/${id}.webp` : null;
}

// What the years of a career put on the shelves.
export function cabinetOf(history) {
  const f1 = history.filter((h) => h.series === "f1");
  const first = (label, key) => {
    const h = f1.find((x) => x[key]);
    return h ? [{ label, race: h[key], year: h.year }] : [];
  };
  return {
    shelves: { driver: f1.filter((h) => h.title), team: f1.filter((h) => h.teamTitle), junior: history.filter((h) => h.title && h.series !== "f1") },
    firsts: [...first("First podium", "firstPodium"), ...first("First win", "firstWin")],
  };
}
