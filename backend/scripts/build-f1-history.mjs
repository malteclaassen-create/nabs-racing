// ---------------------------------------------------------------------------
// Cuts the results of real Formula 1 down to what the games need, for the F1
// pack (src/lib/f1Pack.js):
//
//   node scripts/build-f1-history.mjs <folder with the f1db CSV files>
//
// Source: F1DB, https://github.com/f1db/f1db, licence CC BY 4.0. The page names it.
// Take the "f1db-csv" file of the newest release after a season.
// ---------------------------------------------------------------------------
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
function read(name) {
  const text = readFileSync(join(dir, `f1db-${name}.csv`), "utf8");
  const rows = [];
  let row = [""];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') row[row.length - 1] += c;
      else if (text[i + 1] === '"') { row[row.length - 1] += '"'; i++; } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") row.push("");
    else if (c === "\n") { rows.push(row); row = [""]; } else if (c !== "\r") row[row.length - 1] += c;
  }
  if (row.length > 1) rows.push(row);
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const code = new Map(read("countries").map((c) => [c.id, c.alpha2Code.toLowerCase()]));
const races = new Map(read("races").map((r) => [r.id, r]));
// Named on the entry list, but never at the start.
const ABSENT = new Set(["DNS", "DNQ", "DNPQ", "DNP", "WD", "EX"]);
const results = read("races-race-results").filter((r) => !ABSENT.has(r.positionText));
console.log("position texts:", [...new Set(results.map((r) => r.positionText).filter((t) => !/^\d+$/.test(t)))].join(" "));

// Names nobody would type.
const CALLED = { Sirius: "Sochi" };
const index = (ids) => new Map(ids.map((id, i) => [id, i]));
const last = new Map();
const first = new Map();
for (const r of results) {
  if (!first.has(r.driverId)) first.set(r.driverId, Number(r.year));
  last.set(r.driverId, r);
}
const drivers = read("drivers").filter((d) => last.has(d.id));
const teams = read("constructors").filter((t) => results.some((r) => r.constructorId === t.id));
const held = new Set(results.map((r) => races.get(r.raceId).circuitId));
const circuits = read("circuits").filter((c) => held.has(c.id));
const [di, ti, ci] = [drivers, teams, circuits].map((l) => index(l.map((x) => x.id)));

const byRace = new Map();
for (const r of results) {
  if (!byRace.has(r.raceId)) byRace.set(r.raceId, []);
  byRace.get(r.raceId).push(di.get(r.driverId), ti.get(r.constructorId), Number(r.positionNumber) || 0);
}
const out = {
  source: "F1DB, https://github.com/f1db/f1db, CC BY 4.0",
  // id, name, country, starts, wins, titles, first year, last year, last team
  drivers: drivers.map((d) => [
    d.id, d.name, code.get(d.nationalityCountryId), Number(d.totalRaceStarts), Number(d.totalRaceWins), Number(d.totalChampionshipWins),
    first.get(d.id), Number(last.get(d.id).year), ti.get(last.get(d.id).constructorId),
  ]),
  teams: teams.map((t) => [t.id, t.name]),
  circuits: circuits.map((c) => [c.id, CALLED[c.name] || c.name, code.get(c.countryId)]),
  // year, circuit, then driver, team, position (0 = not classified) over and over
  races: [...byRace].map(([id, flat]) => [Number(races.get(id).year), ci.get(races.get(id).circuitId), flat]),
};
const file = new URL("../src/data/f1History.json", import.meta.url);
writeFileSync(file, JSON.stringify(out));
console.log(`${out.drivers.length} drivers, ${out.teams.length} teams, ${out.circuits.length} circuits, ${out.races.length} races, ${Math.round(JSON.stringify(out).length / 1024)} KB`);
