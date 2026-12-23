// The dive of One in a Billion, without a picture: how deep, how long, and what
// is written on the way. A point is ten metres, so all seven questions at their
// rarest reach the bottom at 7,000 m.

export const BOTTOM = 7000;
export const depthOf = (score) => score * 10;

export const TIERS = [
  { points: 15, name: "Obvious" },
  { points: 35, name: "Known" },
  { points: 60, name: "Rare" },
  { points: 85, name: "Very rare" },
  { points: 100, name: "One in a billion" },
];

// The lines one question's dive can pass, counted from where it began.
export const tierLines = (from) => TIERS.map((t) => ({ ...t, depth: from + depthOf(t.points) }));

// How long it takes to get down there: longer for a rarer one, but never so
// long that it is a wait. Without points the car only shudders.
export const diveMs = (metres) => (metres > 0 ? 1300 + metres * 2.3 : 700);

// Where the car is after `t` of the dive (0 to 1): off quickly, and slower and
// slower towards the end, so that every line could be the last.
export function depthAt(from, to, t) {
  if (t <= 0) return from;
  if (t >= 1) return to;
  return from + (to - from) * (1 - (1 - t ** 1.3) ** 1.9);
}

export const NOTES = [
  [110, "Ascari went in here in 1955"],
  [270, "Last chance for a pit stop"],
  [520, "Track limits no longer apply"],
  [790, "The stewards cannot see you here"],
  [1120, "Engine temperature: very low"],
  [1480, "DRS enabled, no effect"],
  [1950, "No radio from here on"],
  [2440, "Blue flag, from a whale"],
  [3130, "Still quicker than the safety car"],
  [3800, "The Titanic lies this deep"],
  [4460, "Tyres: full wets"],
  [5180, "Somebody lost a wheel nut here"],
  [5920, "Nobody has ever set a lap down here"],
  [6560, "Scrutineering will have questions"],
];

const WATER = [
  [0, [38, 128, 178]],
  [300, [20, 84, 134]],
  [1000, [11, 48, 90]],
  [2500, [7, 26, 56]],
  [4500, [4, 13, 32]],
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
