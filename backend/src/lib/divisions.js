// ---------------------------------------------------------------------------
// Division 2.
//
// Newcomers race in a field of their own: same evening, same briefing, but
// qualifying and race run on the league's second server, in parallel with the
// main race on the first. Division 1 keeps its two tiers; Division 2 has one
// tier for everybody and teams of its own (they may share a name with a
// Division 1 team, two Red Bulls are fine, they are separate rows).
//
// How it is stored:
//   * A Division 2 team is a Team with tier 3. Every reader that asks for
//     tier 1 or tier 2 therefore never sees one, and the Division 1 tables
//     stay exactly what they were.
//   * A driver is in Division 2 when their team is (Driver.tier follows the
//     team, so 3 as well). There is ONE Reserve pool for both divisions. A
//     reserve gets into a race by taking over a seat on the Driver Market
//     (lib/reserveRules.js), and counts on the grid of that seat's division:
//     Division 1's with a Division 1 seat (filledDivision1Seats), Division
//     2's otherwise (division2Grid). "Otherwise" also covers a reserve an
//     admin put on a grid by hand, and an answer from before this rule.
//     (League call, 2026-11-27. Before that a reserve signed up on Division
//     1's grid.) The old Driver.division column (a Division 2 side of the
//     pool) is no longer read.
//   * The Division 2 classification of a round sits on a hidden CHILD race row
//     like a sprint's (Race.parentRaceId), told apart by Race.division = 2.
//     The child is SPECIAL-typed and isSpecialEvent, so nothing that counts
//     rounds, signs people up or keeps records ever mistakes it for a round.
//     The Division 2 standings find it through readDivisionChildren below.
//   * Season.division2 switches the division on for a season; Race.capacity2
//     is the second field's grid size (null = the round's own capacity).
//
// All of these are raw-SQL columns (ensureAppSchema), so every read and write
// of them goes through here.
// ---------------------------------------------------------------------------
import { writeRaceType } from "./raceTypes.js";
import { raceKickoff, LEAGUE_TZ } from "./raceKickoff.js";

export const DIV2_TIER = 3;

// Which division a driver's SEAT is in: 1 or 2. `driver` needs tier; `team`
// is optional and wins when given, because a driver row's tier can lag a team
// that was just re-tiered. A reserve has no seat and comes out as 1 here;
// which grid they are on is a question per race (division2Grid below).
export function divisionOf(driver, team = driver?.team) {
  const tier = team?.tier ?? driver?.tier;
  return tier === DIV2_TIER ? 2 : 1;
}

// Driver id -> division for every driver of a season (only Division 2 rows
// appear; anyone missing is Division 1).
export async function readDivision2Drivers(prisma, seasonId) {
  try {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT d."id" FROM "Driver" d LEFT JOIN "Team" t ON t."id" = d."teamId"
        WHERE d."seasonId" = ? AND (t."tier" = ? OR d."tier" = ?)`,
      seasonId,
      DIV2_TIER,
      DIV2_TIER
    );
    return new Set(rows.map((r) => r.id));
  } catch {
    return new Set();
  }
}

// The Division 2 drivers of a season that RUNS Division 2 (Season.division2);
// an empty set otherwise, so a season with the switch off has one grid.
export async function activeDivision2Drivers(prisma, seasonId) {
  if (!(await seasonHasDivision2(prisma, seasonId))) return new Set();
  return readDivision2Drivers(prisma, seasonId);
}

// Who took over a Division 2 seat for this race on the Driver Market (a
// filled offer from a Division 2 team): the reserves who race in Division 2
// that night and count on its grid. Set of driver ids; empty on any error.
export async function filledDivision2Seats(prisma, raceId) {
  if (!raceId) return new Set();
  try {
    const rows = await prisma.seatOffer.findMany({
      where: { raceId, status: "FILLED", filledById: { not: null } },
      select: { filledById: true, team: { select: { tier: true } } },
    });
    return new Set(rows.filter((r) => r.team?.tier === DIV2_TIER).map((r) => r.filledById));
  } catch {
    return new Set();
  }
}

// Who took over a Division 1 seat for this race on the Driver Market (a
// filled offer from a team that is not a Division 2 team): the reserves who
// race in Division 1 that night. Set of driver ids; empty on any error.
export async function filledDivision1Seats(prisma, raceId) {
  if (!raceId) return new Set();
  try {
    const rows = await prisma.seatOffer.findMany({
      where: { raceId, status: "FILLED", filledById: { not: null } },
      select: { filledById: true, team: { select: { tier: true } } },
    });
    return new Set(rows.filter((r) => r.team?.tier !== DIV2_TIER).map((r) => r.filledById));
  } catch {
    return new Set();
  }
}

// The season's reserves: everybody in the Reserve pool (the tier-0 team).
export async function readReserveDrivers(prisma, seasonId) {
  try {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT d."id" FROM "Driver" d LEFT JOIN "Team" t ON t."id" = d."teamId"
        WHERE d."seasonId" = ? AND COALESCE(t."tier", d."tier") = 0`,
      seasonId
    );
    return new Set(rows.map((r) => r.id));
  } catch {
    return new Set();
  }
}

// Everybody who would line up on Division 2's grid for one race: the Division
// 2 teams' drivers, and every reserve who has not taken over a Division 1 seat
// for it (so one with a Division 2 seat, and one an admin entered by hand). Empty for a season that runs one division. `race` needs id and
// seasonId.
export async function division2Grid(prisma, race) {
  if (!race?.seasonId || !(await seasonHasDivision2(prisma, race.seasonId))) return new Set();
  const [grid, reserves, inDivision1] = await Promise.all([
    readDivision2Drivers(prisma, race.seasonId),
    readReserveDrivers(prisma, race.seasonId),
    filledDivision1Seats(prisma, race.id),
  ]);
  for (const id of reserves) if (!inDivision1.has(id)) grid.add(id);
  return grid;
}

// The reserve-pool flag of the given drivers: Map driverId -> 2 (only the
// Division 2 pool appears). No longer used to place anybody (one pool); kept
// for old rows.
export async function readDriverDivisions(prisma, driverIds) {
  const ids = [...new Set(driverIds || [])].filter(Boolean);
  if (!ids.length) return new Map();
  try {
    const qs = ids.map(() => "?").join(",");
    const rows = await prisma.$queryRawUnsafe(
      `SELECT "id", "division" FROM "Driver" WHERE "division" = 2 AND "id" IN (${qs})`,
      ...ids
    );
    return new Map(rows.map((r) => [r.id, 2]));
  } catch {
    return new Map();
  }
}

export async function writeDriverDivision(prisma, driverId, division) {
  const value = Number(division) === 2 ? 2 : null;
  await prisma.$executeRawUnsafe(`UPDATE "Driver" SET "division" = ? WHERE "id" = ?`, value, driverId);
  return value;
}

// Is Division 2 switched on for this season?
export async function seasonHasDivision2(prisma, seasonId) {
  if (!seasonId) return false;
  try {
    const rows = await prisma.$queryRawUnsafe(`SELECT "division2" FROM "Season" WHERE "id" = ?`, seasonId);
    return !!Number(rows[0]?.division2);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Is Division 2 racing beside Division 1 right now?
//
// The second server is Division 2's only for the race itself. The rest of the
// week it is a practice server like any other, and a Live page that calls it
// "Division 2" on a Tuesday is naming a race that is not on. So the page
// offers the two boards by division only when both of these hold:
//
//   1. it is race day: a championship round of the season is on today
//      (German time, like every other "today" of the league), and
//   2. both servers have the same circuit loaded and their drivers are in the
//      same car, which is what the second field racing the same round looks
//      like from here.
//
// Outside of that the page goes back to what the series' own assignment says
// (lib/liveServers.js), and nobody is sent to the second server by default.
// ---------------------------------------------------------------------------

// A race started in the evening is still "tonight's race" after midnight, for
// whoever is still on the page when the second field finishes late.
const RACE_NIGHT_MS = 8 * 3_600_000;

const leagueDay = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: LEAGUE_TZ });

// `races` are the season's championship rounds (anything with a `date`).
export function isRaceDay(races, now = new Date()) {
  const at = new Date(now).getTime();
  return (races || []).some((r) => {
    const kickoff = raceKickoff(r?.date);
    if (!kickoff) return false;
    const start = kickoff.getTime();
    return leagueDay(start) === leagueDay(at) || (at >= start && at - start < RACE_NIGHT_MS);
  });
}

// The circuit only, by its AC folder (services/liveTiming.js getTrackIds). The
// layout is left out on purpose: a typo'd or renamed layout on one server must
// not take the switch away in the middle of a race night.
const trackFolder = (ids) => String(ids?.track || "").trim().toLowerCase();

export function sameCircuit(a, b) {
  const one = trackFolder(a);
  return !!one && one === trackFolder(b);
}

// The car a server's field is driving, by its AC folder, read off the board's
// entries (the server's status names no car of its own, only the drivers'
// cars do). The most common one wins, so a stray old lap on another car or a
// safety car does not decide it. Null while nobody has been on the server.
export function fieldCar(entries) {
  const counts = new Map();
  for (const e of entries || []) {
    if (e?.isSafetyCar) continue;
    const car = String(e?.carModel || "").trim().toLowerCase();
    if (car) counts.set(car, (counts.get(car) || 0) + 1);
  }
  let best = null;
  for (const [car, n] of counts) if (!best || n > best[1]) best = [car, n];
  return best ? best[0] : null;
}

// Same car on both boards. Never true while either has nobody to say which.
export function sameCar(a, b) {
  const one = fieldCar(a);
  return !!one && one === fieldCar(b);
}

// Same circuit AND same car: what two servers set up for the same race look
// like. Only then does the Live page offer both of them.
export function sameSetup(a, b) {
  return sameCircuit(a?.track, b?.track) && sameCar(a?.entries, b?.entries);
}

// `mainTrack` and `otherTrack` are what the two servers have loaded.
// `mainCars` and `otherCars` are the two boards' entries, for the car: the
// switch waits until both servers run the same car as well as the same circuit.
export async function division2OnAir(prisma, seasonId, { mainTrack, otherTrack, mainCars, otherCars, now = new Date() } = {}) {
  if (!seasonId || !sameSetup({ track: mainTrack, entries: mainCars }, { track: otherTrack, entries: otherCars })) return false;
  try {
    const at = new Date(now).getTime();
    // Division 2's own row of a round is a hidden special event (see the top
    // of this file), so this reads the rounds themselves and nothing else.
    const races = await prisma.race.findMany({
      where: {
        seasonId,
        isSpecialEvent: false,
        date: { gte: new Date(at - 2 * 86_400_000), lte: new Date(at + 2 * 86_400_000) },
      },
      select: { date: true },
    });
    return isRaceDay(races, now);
  } catch {
    return false;
  }
}

export async function writeSeasonDivision2(prisma, seasonId, on) {
  await prisma.$executeRawUnsafe(`UPDATE "Season" SET "division2" = ? WHERE "id" = ?`, on ? 1 : 0, seasonId);
  return !!on;
}

// Map raceId -> true for the given ids that ARE Division 2 children.
export async function readDivisionChildIds(prisma, raceIds) {
  const ids = [...new Set(raceIds || [])].filter(Boolean);
  if (!ids.length) return new Set();
  try {
    const qs = ids.map(() => "?").join(",");
    const rows = await prisma.$queryRawUnsafe(
      `SELECT "id" FROM "Race" WHERE "division" = 2 AND "id" IN (${qs})`,
      ...ids
    );
    return new Set(rows.map((r) => r.id));
  } catch {
    return new Set();
  }
}

// Map parentRaceId -> Division 2 child id for the given rounds.
export async function readDivisionChildren(prisma, parentIds) {
  const ids = [...new Set(parentIds || [])].filter(Boolean);
  if (!ids.length) return new Map();
  try {
    const qs = ids.map(() => "?").join(",");
    const rows = await prisma.$queryRawUnsafe(
      `SELECT "id", "parentRaceId" FROM "Race" WHERE "division" = 2 AND "parentRaceId" IN (${qs})`,
      ...ids
    );
    return new Map(rows.map((r) => [r.parentRaceId, r.id]));
  } catch {
    return new Map();
  }
}

// Map Division 2 child id -> its round's race id.
export async function readDivisionParents(prisma, childIds) {
  const ids = [...new Set(childIds || [])].filter(Boolean);
  if (!ids.length) return new Map();
  try {
    const qs = ids.map(() => "?").join(",");
    const rows = await prisma.$queryRawUnsafe(
      `SELECT "id", "parentRaceId" FROM "Race" WHERE "division" = 2 AND "parentRaceId" IS NOT NULL AND "id" IN (${qs})`,
      ...ids
    );
    return new Map(rows.map((r) => [r.id, r.parentRaceId]));
  } catch {
    return new Map();
  }
}

// Round capacity of the second field: Map raceId -> capacity2 (null = the
// round's own capacity, which is what the caller falls back to).
export async function readCapacity2(prisma, raceIds) {
  const ids = [...new Set(raceIds || [])].filter(Boolean);
  if (!ids.length) return new Map();
  try {
    const qs = ids.map(() => "?").join(",");
    const rows = await prisma.$queryRawUnsafe(
      `SELECT "id", "capacity2" FROM "Race" WHERE "id" IN (${qs})`,
      ...ids
    );
    return new Map(rows.map((r) => [r.id, r.capacity2 == null ? null : Number(r.capacity2)]));
  } catch {
    return new Map();
  }
}

export async function writeCapacity2(prisma, raceId, value) {
  const n = value === "" || value == null ? null : Math.max(1, Math.min(200, Math.round(Number(value))));
  await prisma.$executeRawUnsafe(
    `UPDATE "Race" SET "capacity2" = ? WHERE "id" = ?`,
    Number.isFinite(n) ? n : null,
    raceId
  );
  return Number.isFinite(n) ? n : null;
}

// Find or create the Division 2 child of a round. `parent` is the full race
// row. Refuses a parent that is itself a child (a sprint or another division).
export async function ensureDivisionChild(prisma, parent) {
  const own = await prisma.$queryRawUnsafe(`SELECT "parentRaceId" FROM "Race" WHERE "id" = ?`, parent.id).catch(() => []);
  if (own[0]?.parentRaceId) {
    const err = new Error("Division 2 results belong to a round, not to a sprint or another division");
    err.status = 400;
    throw err;
  }
  const existingId = (await readDivisionChildren(prisma, [parent.id])).get(parent.id);
  if (existingId) return prisma.race.findUnique({ where: { id: existingId } });

  const child = await prisma.race.create({
    data: {
      number: null,
      track: parent.track,
      date: parent.date,
      seasonId: parent.seasonId,
      // Not a round of its own: every round-counting read filters on this.
      // The division's standings find it through the parent link.
      isSpecialEvent: true,
    },
  });
  await writeRaceType(prisma, child.id, "SPECIAL");
  await prisma.$executeRawUnsafe(
    `UPDATE "Race" SET "parentRaceId" = ?, "division" = 2 WHERE "id" = ?`,
    parent.id,
    child.id
  );
  // The flag and the race length, so the child's own page reads right.
  try {
    const rows = await prisma.$queryRawUnsafe(`SELECT "country", "raceLaps", "qualiMinutes" FROM "Race" WHERE "id" = ?`, parent.id);
    const p = rows[0] || {};
    await prisma.$executeRawUnsafe(
      `UPDATE "Race" SET "country" = ?, "raceLaps" = ?, "qualiMinutes" = ? WHERE "id" = ?`,
      p.country ?? null,
      p.raceLaps ?? null,
      p.qualiMinutes ?? null,
      child.id
    );
  } catch {
    /* cosmetic only */
  }
  return prisma.race.findUnique({ where: { id: child.id } });
}

// The Division 2 classifications of the given rounds, for the readers that
// rate them beside the rounds (driverRatingsService, careerRatingService).
// Completed children only, each wearing its round's number (so an "as of
// round N" cut keeps it with its evening) and `div2Of` = the round's id.
// Returns { races, div2Ids, parentOf } with only the Division 2 rows in
// `races`; the caller adds them to its own list.
export async function withDivisionClassifications(prisma, rounds) {
  const list = (rounds || []).filter((r) => r?.id && !r.sprintOf);
  const empty = { races: [], div2Ids: new Set(), parentOf: new Map() };
  const childOf = await readDivisionChildren(prisma, list.map((r) => r.id)); // round -> child
  if (!childOf.size) return empty;
  const parentOf = new Map([...childOf].map(([round, child]) => [child, round]));
  const children = await prisma.race.findMany({ where: { id: { in: [...parentOf.keys()] } } }).catch(() => []);
  const byId = new Map(list.map((r) => [r.id, r]));
  const races = [];
  const div2Ids = new Set();
  for (const child of children) {
    if (!child.isCompleted) continue;
    const round = byId.get(parentOf.get(child.id));
    if (!round) continue;
    div2Ids.add(child.id);
    races.push({ ...child, number: round.number, div2Of: round.id });
  }
  return { races, div2Ids, parentOf };
}
