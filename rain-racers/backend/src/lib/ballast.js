import { buildStandings } from "./standings.js";

// Success ballast: the drivers who did well carry weight (and/or a
// restrictor) in the next round. Worked out from the stored results every
// time, like the standings, so a changed result or penalty changes the
// ballast too.
//
//   OFF         no ballast
//   STANDINGS   by the championship position after the rounds before this
//               one (P1 of the championship gets the first value, ...)
//   LAST_ROUND  by the result of the last raced round before this one (the
//               round's points, as on its podium)
//
// The tables are kg (and restrictor %) for P1, P2, ...; positions past the
// end of a table carry nothing.
export const BALLAST_MODES = ["OFF", "STANDINGS", "LAST_ROUND"];

const parse = (json) => {
  try {
    const list = JSON.parse(json || "[]");
    return Array.isArray(list) ? list.map((n) => Math.max(0, Number(n) || 0)) : [];
  } catch {
    return [];
  }
};

export function ballastRules(season) {
  const mode = BALLAST_MODES.includes(season?.ballastMode) ? season.ballastMode : "OFF";
  const kg = parse(season?.ballastTable);
  const restrictor = parse(season?.restrictorTable);
  return { mode, kg, restrictor, on: mode !== "OFF" && (kg.some((n) => n > 0) || restrictor.some((n) => n > 0)) };
}

// The ballast for `race` (a round of the season), from `races` (all the
// season's rounds, each with `results` and `qualifying` as for the
// standings). Returns { mode, basedOn, drivers: [{ driver, team, position,
// kg, restrictor }] }, only drivers carrying something, heaviest first.
// basedOn = the rounds the positions come from ([] = nothing raced before:
// no ballast yet).
export function ballastFor(race, races, settings, { season = null, manualPoints = [] } = {}) {
  const rules = ballastRules(season);
  const empty = { mode: rules.mode, basedOn: [], drivers: [] };
  if (!rules.on || !race) return empty;
  const before = races.filter((r) => r.round < race.round && r.results?.length).sort((a, b) => a.round - b.round);
  if (!before.length) return empty;

  let rows;
  let basedOn;
  if (rules.mode === "STANDINGS") {
    // the table as it stood: drops and a champion named by hand do not apply
    // mid-season
    const s = buildStandings(before, settings, { season: { ...season, championId: null, dropWorst: 0 }, manualPoints });
    rows = s.drivers;
    basedOn = before.map((r) => r.round);
  } else {
    const last = before[before.length - 1];
    const s = buildStandings([last], settings, { season: { ...season, championId: null, dropWorst: 0 } });
    rows = s.drivers;
    basedOn = [last.round];
  }

  const drivers = rows
    .map((d) => ({
      driver: { id: d.id, name: d.name, number: d.number, country: d.country },
      team: d.team,
      position: d.position,
      kg: rules.kg[d.position - 1] ?? 0,
      restrictor: rules.restrictor[d.position - 1] ?? 0,
    }))
    .filter((d) => d.kg > 0 || d.restrictor > 0);
  return { mode: rules.mode, basedOn, drivers };
}

// Lines for the Assetto Corsa server's entry_list.ini: the BALLAST and
// RESTRICTOR of each car go under its [CAR_n] block, found by the driver's
// Steam id (GUID). `guidOf(driverId)` gives it (null = unknown).
export function entryListLines(ballast, guidOf) {
  return ballast.drivers.map((d) => {
    const guid = guidOf(d.driver.id);
    return [`; ${d.driver.name}${guid ? ` (GUID=${guid})` : " (no Steam id on file)"}`, `BALLAST=${d.kg}`, `RESTRICTOR=${d.restrictor}`].join("\n");
  }).join("\n\n");
}
