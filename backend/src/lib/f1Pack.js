// ---------------------------------------------------------------------------
// The packs of the endless mode: Guess the Driver and One in a Nabsillion with
// NABS (the league's own, services/gamesService.js), with real Formula 1, or
// with both mixed. This makes the F1 pools in the shape the games know, from
// data/f1History.json (scripts/build-f1-history.mjs; F1DB, CC BY 4.0).
//
// Every id of the F1 pack begins with "f1:", so a mixed game can tell them apart.
// ---------------------------------------------------------------------------
import { readFileSync } from "node:fs";
import { compareNumber, continentOf } from "./games.js";
import { buildQuestions } from "./billion.js";

export const PACKS = ["nabs", "f1", "mixed"];
export const PACK_GAMES = ["driver", "billion"];

// Guess the Driver takes who raced from 2000 on; before that it would be names
// few would know. To be the answer it takes more than a season or two.
const SINCE = 2000;
const ANSWER_STARTS = 30;
// Quiz questions about a season or a teammate need a time people remember.
const SEASON_SINCE = 1985;
const MATE_SINCE = 1981;
const TEAM_RACES = 80;

// Our league and Formula 1 write some teams differently.
const SAME = { redbullracing: "redbull", haasf1team: "haas", racingbull: "racingbulls", visacashapprb: "rb", stakef1team: "sauber", kicksauber: "sauber", brawngp: "brawn" };
export const teamKeyOf = (name) => {
  const key = String(name || "").toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");
  return SAME[key] || key;
};

let made = null;
export function f1Pools() {
  return (made ||= build());
}

function build() {
  const data = JSON.parse(readFileSync(new URL("../data/f1History.json", import.meta.url), "utf8"));
  const people = data.drivers.map(([id, name, country, starts, wins, titles, first, last, team]) => ({
    id: `f1:${id}`, name, country, starts, wins, titles, first, lastSeason: last, league: "F1",
    team: data.teams[team][1], teamKey: teamKeyOf(data.teams[team][1]), teamKeys: new Set(),
    handle: null, photoUrl: null, teamColor: null, rating: null,
  }));
  const tracks = data.circuits.map(([id, name, country]) => ({ id: `f1:${id}`, name, country }));
  const facts = [];
  const raced = new Map(); // team -> how many races it was in
  data.races.forEach(([year, circuit, flat], race) => {
    const track = tracks[circuit];
    const there = new Set();
    for (let i = 0; i < flat.length; i += 3) {
      const d = people[flat[i]];
      const [team, teamName] = data.teams[flat[i + 1]];
      d.teamKeys.add(teamKeyOf(teamName));
      there.add(team);
      facts.push({
        person: d.id, name: d.name, race, track: track.id, trackName: track.name, continent: continentOf(track.country),
        team, teamName, season: `f1:${year}`, seasonName: `the ${year} season`, position: flat[i + 2] || null,
      });
    }
    for (const team of there) raced.set(team, (raced.get(team) || 0) + 1);
  });
  for (const d of people) d.teamKeys = [...d.teamKeys];

  const byId = new Map(people.map((d) => [d.id, d]));
  const trackById = new Map(tracks.map((t) => [t.id, t]));
  const byName = (a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" });
  const keep = (q) => {
    if (/[sS]eason$/.test(q.kind)) return Number(q.about.slice(3)) >= SEASON_SINCE;
    if (/[tT]eam$/.test(q.kind)) return raced.get(q.about) >= TEAM_RACES;
    return q.kind !== "mate" || byId.get(q.about).first >= MATE_SINCE;
  };
  const questions = buildQuestions(facts, { race: "a Formula 1 race", track: "A Formula 1 track", keep });
  const bank = new Map([...questions.values()].map((q) => [`f1:${q.key}`, { ...q, key: `f1:${q.key}`, league: "F1" }]));
  const pool = people.filter((d) => d.lastSeason >= SINCE).sort(byName);
  return {
    driver: { pool, answers: pool.filter((d) => d.starts >= ANSWER_STARTS), find: (id) => byId.get(id), compare: compareF1 },
    billion: { pool: [...people].sort(byName), tracks: [...tracks].sort(byName), bank, find: (type, id) => (type === "track" ? trackById : byId).get(id) },
  };
}

const sameOr = (hit) => ({ state: hit ? "hit" : "miss", dir: null });
const teamMark = (guess, answer) => {
  const now = guess.teamKey === answer.teamKey;
  return { state: now ? "hit" : answer.teamKeys.includes(guess.teamKey) ? "near" : "miss", dir: null };
};
function compareF1(guess, answer) {
  return {
    team: teamMark(guess, answer),
    country: sameOr(guess.country === answer.country),
    lastSeason: compareNumber(guess.lastSeason, answer.lastSeason, 3),
    starts: compareNumber(guess.starts, answer.starts, 20),
    wins: compareNumber(guess.wins, answer.wins, 3),
    titles: compareNumber(guess.titles, answer.titles, 1),
  };
}
function compareMixed(guess, answer) {
  return {
    league: sameOr(guess.league === answer.league),
    team: teamMark(guess, answer),
    country: sameOr(!!guess.country && guess.country === answer.country),
    starts: compareNumber(guess.starts, answer.starts, 15),
    wins: compareNumber(guess.wins, answer.wins, 3),
  };
}

// Both in one: `nabs` are the league's pools, `answers` who of them can be the answer.
export function mixedPools(nabs, answers) {
  const f1 = f1Pools();
  const isF1 = (id) => String(id).startsWith("f1:");
  const made = new Map(); // one object per person, the games compare them with ===
  const ours = (d) => {
    if (!d) return undefined;
    if (!made.has(d)) made.set(d, { ...d, league: "NABS", teamKey: teamKeyOf(d.team), teamKeys: d.teamKeys.map(teamKeyOf) });
    return made.get(d);
  };
  return {
    driver: {
      pool: [...nabs.driver.pool.map(ours), ...f1.driver.pool],
      answers: [...answers.map(ours), ...f1.driver.answers],
      find: (id) => (isF1(id) ? f1.driver.find(id) : ours(nabs.driver.find(id))),
      compare: compareMixed,
    },
    billion: {
      bank: new Map([...[...nabs.billion.bank].map(([k, q]) => [k, { ...q, league: "NABS" }]), ...f1.billion.bank]),
      find: (type, id) => (isF1(id) ? f1.billion : nabs.billion).find(type, id),
    },
  };
}
