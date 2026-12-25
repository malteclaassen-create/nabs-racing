// Finds four big Formula 1 races in played careers and keeps them for the
// preview, as they stand on the morning of the race: node make-races.mjs
import { writeFileSync } from "node:fs";
import { begin, choose, viewOf } from "../../../backend/src/lib/roadToF1.js";
import { OUTLINES } from "../../../backend/src/lib/outlines.js";

const want = [["Monza", false], ["Spa", true], ["Monaco", false], ["Suzuka", true]];
const found = new Map();
for (let seed = 1; found.size < want.length && seed < 6000; seed++) {
  let c = begin({ name: "You", number: 7, country: "de", style: "aggressive" }, seed);
  for (let i = 0; c.phase !== "over" && i < 160; i++) {
    const v = viewOf(c);
    if (c.phase === "raceday" && c.series === "f1") {
      const venue = { Italy: "Monza", Belgium: "Spa", Monaco: "Monaco", Japan: "Suzuka" }[v.day.name];
      const hit = want.find(([k, wet]) => k === venue && wet === v.day.wet);
      if (hit && !found.has(venue) && v.day.grid >= 6 && v.day.grid <= 12 && v.day.rival && Math.abs(v.day.rival - v.day.grid) < 5)
        // On the site only the last race of a year has the lights; here they all do.
        found.set(venue, { circuit: venue, outline: OUTLINES[venue], career: { ...c, day: { ...c.day, lights: true } } });
    }
    c = choose(c, c.phase === "raceday" ? 1 : 0);
  }
}
writeFileSync(new URL("./races.json", import.meta.url), JSON.stringify(want.map(([k]) => found.get(k)).filter(Boolean)));
console.log([...found.keys()]);
