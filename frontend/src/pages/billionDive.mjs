// The dive of One in a Nabsillion, without a picture: how deep, how long, and what
// is written on the way. Every question is a dive of its own from the quay, and a
// point is ten metres: one in a nabsillion lands on the bottom at 1,000 m.

export const BOTTOM = 1000;
export const depthOf = (points) => points * 10;

export const TIERS = [
  { points: 15, name: "Obvious" },
  { points: 35, name: "Known" },
  { points: 60, name: "Rare" },
  { points: 85, name: "Very rare" },
  { points: 100, name: "One in a nabsillion" },
];

// The lines a dive can pass.
export const LINES = TIERS.map((t) => ({ ...t, depth: depthOf(t.points) }));

// Off the quay and into the water, before the dive itself.
export const JUMP_MS = 950;

// How long it takes to get down there: longer for a rarer one, but never so
// long that it is a wait. Without points the car only shudders on
// the quay.
export const diveMs = (metres) => (metres > 0 ? 1300 + metres * 2.3 : 700);

// Where the car is after `t` of the dive (0 to 1): off quickly, and slower and
// slower towards the end, so that every line could be the last.
export function depthAt(to, t) {
  if (t <= 0) return 0;
  if (t >= 1) return to;
  return to * (1 - (1 - t ** 1.3) ** 1.9);
}

export const NOTES = [
  [75, "Ascari went in here in 1955"],
  [205, "Last chance for a pit stop"],
  [290, "Track limits no longer apply"],
  [420, "DRS enabled, no effect"],
  [500, "The stewards cannot see you here"],
  [680, "No radio from here on"],
  [765, "Tyres: full wets"],
  [920, "Nobody has ever set a lap down here"],
];

const WATER = [
  [0, [38, 128, 178]],
  [150, [20, 84, 134]],
  [350, [11, 48, 90]],
  [600, [7, 26, 56]],
  [850, [4, 13, 32]],
  [BOTTOM, [2, 6, 16]],
];
// The colour of the water at that depth, as "rgb(r,g,b)".
export function waterAt(depth) {
  const d = Math.min(Math.max(depth, 0), BOTTOM);
  const i = Math.max(1, WATER.findIndex(([at]) => at >= d));
  const [[a, from], [b, to]] = [WATER[i - 1], WATER[i]];
  const t = (d - a) / (b - a);
  return `rgb(${from.map((c, k) => Math.round(c + (to[k] - c) * t)).join(",")})`;
}
