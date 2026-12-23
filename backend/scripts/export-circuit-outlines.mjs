// Writes backend/src/data/circuitOutlines.json from the outlines the site
// draws (frontend/src/data/circuits.js), for the daily track games. Run it
// after a circuit was added there: node backend/scripts/export-circuit-outlines.mjs
//
// Here a lap begins at the start line and runs the racing direction, as far as
// that is known (circuit-starts.json, from find-circuit-starts.mjs): `start`
// says whether it is.
import { readFileSync, writeFileSync } from "node:fs";
import { CIRCUITS } from "../../frontend/src/data/circuits.js";
import { pathPoints } from "../src/lib/skillGames.js";

const starts = JSON.parse(readFileSync(new URL("./circuit-starts.json", import.meta.url), "utf8"));

// The same closed line, begun at another point of it.
function recut(path, { at, reversed }) {
  const pts = pathPoints(path);
  const loop = [...pts, pts[0]];
  const lens = loop.slice(1).map((p, i) => Math.hypot(p[0] - loop[i][0], p[1] - loop[i][1]));
  let left = lens.reduce((a, b) => a + b, 0) * at;
  let i = 0;
  while (i < lens.length - 1 && left > lens[i]) left -= lens[i++];
  const t = lens[i] ? left / lens[i] : 0;
  const first = [0, 1].map((k) => Math.round((loop[i][k] + (loop[i + 1][k] - loop[i][k]) * t) * 10) / 10);
  const rest = [...pts.slice(i + 1), ...pts.slice(0, i + 1)];
  const lap = [first, ...(reversed ? rest.reverse() : rest)];
  const line = lap.filter((p, n) => n === 0 || p.join() !== lap[n - 1].join());
  return `${line.map((p, n) => `${n ? "L" : "M"}${p.join(",")}`).join(" ")} Z`;
}

const out = Object.fromEntries(
  Object.entries(CIRCUITS).map(([key, c]) => [
    key, { box: c.box, start: !!starts[key], path: starts[key] ? recut(c.path, starts[key]) : c.path },
  ])
);
writeFileSync(new URL("../src/data/circuitOutlines.json", import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
console.log(`${Object.keys(out).length} outlines`);
