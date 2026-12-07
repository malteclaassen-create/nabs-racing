// ---------------------------------------------------------------------------
// NABS Racing League - Points calculator
// ---------------------------------------------------------------------------
// The points table and the (critical) Tier-2 constructor re-ranking logic.
// This module is pure / side-effect free so it can be unit-tested and reused
// both at seed time and during AC race import.
// ---------------------------------------------------------------------------
import { resultTeamId } from "../lib/resultTeam.js";

// The league DEFAULT points table — P1..P18 -> points, P19+ = 0 (index 0 ==
// position 1). A season can override it (Season.pointsTable, admin-editable);
// every function below takes the effective table as an optional last argument
// and falls back to this default, so existing callers/data are unaffected.
export const DEFAULT_POINTS_TABLE = [
  35, // P1
  30, // P2
  25, // P3
  22, // P4
  20, // P5
  18, // P6
  16, // P7
  14, // P8
  12, // P9
  10, // P10
  8, // P11
  7, // P12
  6, // P13
  5, // P14
  4, // P15
  3, // P16
  2, // P17
  1, // P18
];

export function getPointsForPosition(position, table = DEFAULT_POINTS_TABLE) {
  if (!position || position < 1) return 0;
  return table[position - 1] ?? 0;
}

// ---------------------------------------------------------------------------
// TIME PENALTIES
// ---------------------------------------------------------------------------
// A penalty is added SECONDS, not places (the league's real rule): the steward
// adds e.g. 5 s or 10 s to a car's total race time, and it drops behind the cars
// it now trails — one place or several, depending on the gaps.
//
// CRUCIAL: total race time is only comparable BETWEEN CARS ON THE SAME LAP. A car
// that retired / ran fewer laps has a much SMALLER total time, yet finished
// behind. So we must NOT just re-sort the whole field by time (that would shoot
// those low-time retirees to the front, ahead of the real winners). Instead, a
// penalised car only bubbles DOWN past cars that genuinely finished behind it on
// the road — i.e. cars with a *larger* total time. A lapped / retired car has a
// smaller total time, so it is never jumped, and the laps-then-time order that
// the AC result file already encodes (the stored positions) is preserved.
//
// CLASSIFICATION (league rule, confirmed 2026-07-04): only FINISHED cars are
// classified, and they are classified contiguously — P1..Pn in road order. A
// DNS/DNF/DSQ car holds NO slot, so everyone behind it moves up (exactly like
// the official result posts, which list the classified field 1..n and the
// non-finishers separately). Historical rounds keep their official points
// (explicit `points` win over a shifted position), and their real gaps only
// sit beyond P18 where every slot is worth 0 — so past standings don't move.
//
// Returns a Map<driverId, effectivePosition> for the FINISHED results.
//
// CAR CLASSES (lib/raceClasses.js): on a multi-class race every result carries
// the class its car ran in (`carClass`), and each class is a classification of
// its own: its own P1..Pn, and a penalty only moves a car among the cars of its
// class. Only the order inside a class matters, so the stored positions may be
// the overall finishing order (an import) or the class order (typed in from
// the results post). A race in one field has no `carClass` anywhere and is
// classified exactly as before.
export function classifyResults(raceResults) {
  if (!raceResults.some((r) => r.carClass)) return classifyField(raceResults);
  const byClass = new Map();
  for (const r of raceResults) {
    const key = r.carClass || "";
    if (!byClass.has(key)) byClass.set(key, []);
    byClass.get(key).push(r);
  }
  const out = new Map();
  for (const rows of byClass.values()) for (const [id, pos] of classifyField(rows)) out.set(id, pos);
  return out;
}

function classifyField(raceResults) {
  const finishers = raceResults
    .filter((r) => (!r.status || r.status === "FINISHED") && r.position != null)
    .sort((a, b) => a.position - b.position);
  const slots = finishers.map((_, i) => i + 1); // contiguous classified slots
  const out = new Map();

  const anyPenalty = finishers.some((r) => (r.penaltySeconds || 0) > 0);
  const haveAllTimes = finishers.every((r) => r.totalTimeMs > 0);

  // No penalty, or no usable time data -> keep the stored finishing ORDER,
  // but still classify contiguously (non-finishers hold no slot).
  if (!anyPenalty || !haveAllTimes) {
    finishers.forEach((r, i) => out.set(r.driverId, slots[i]));
    return out;
  }

  // Start from the real classification (stored finishing order) and let each
  // penalised car sink within its own lap group. Adjacent swap to a fixpoint:
  // swap a (currently ahead) with the car b just behind it only when
  //   - b genuinely finished behind a on the road  (b.origTime >= a.origTime, so
  //     b is same-lap-slower, never a fewer-laps car with a smaller time), AND
  //   - a's penalised time now exceeds b's          (a.adjusted > b.adjusted), AND
  //   - both completed the same number of laps, where both lap counts are
  //     known: a car a lap down that crossed the line after the leader can
  //     carry a LARGER total time than a slow lead-lap car, and must still
  //     never be jumped.
  // Adding seconds can only move a car down, never up.
  const order = finishers.map((r) => ({
    driverId: r.driverId,
    origTime: r.totalTimeMs,
    adjusted: r.totalTimeMs + (r.penaltySeconds || 0) * 1000,
    laps: Number.isInteger(r.laps) ? r.laps : null,
  }));
  const sameLap = (a, b) => a.laps == null || b.laps == null || a.laps === b.laps;
  let swapped = true;
  while (swapped) {
    swapped = false;
    for (let j = 0; j + 1 < order.length; j++) {
      const a = order[j];
      const b = order[j + 1];
      if (b.origTime >= a.origTime && a.adjusted > b.adjusted && sameLap(a, b)) {
        order[j] = b;
        order[j + 1] = a;
        swapped = true;
      }
    }
  }
  order.forEach((c, idx) => out.set(c.driverId, slots[idx]));
  return out;
}

// Returns a copy of the results with each finisher's `position` set to its
// classification. A car moved by a TIME PENALTY is re-scored from its new slot
// (its stale explicit points are dropped). A car that merely moved up because
// a non-finisher released its slot keeps explicit points when it has them
// (historical rounds stay official) and is re-scored from the new slot when it
// doesn't (fresh imports). The stored `position` stays raw, so re-opening a
// round in the editor is idempotent.
export function applyPenalties(raceResults) {
  const classified = classifyResults(raceResults);
  const anyPenalty = raceResults.some((r) => (r.penaltySeconds || 0) > 0);
  return raceResults.map((r) => {
    if (!classified.has(r.driverId)) return r;
    const position = classified.get(r.driverId);
    if (position === r.position) return { ...r, position };
    return { ...r, position, points: anyPenalty ? null : r.points ?? null };
  });
}

// ---------------------------------------------------------------------------
// FASTEST LAP BONUS (Season.fastestLapPoints)
// ---------------------------------------------------------------------------
// The league pays a bonus for the fastest race lap. It is stamped onto the
// holder's result row as `fastestLapBonus` by stampFastestLapBonus below, and
// getDriverResultPoints adds it — so every reader that prices a result (the
// standings, the constructor contributions, the preview, the results page)
// sees the same figure without knowing the rule exists.
//
// Who holds it: per classification (rows grouped by raceId — a sprint and its
// feature race each pay their own), the admin-recorded holder where one is
// on record (lib/raceHonours.js, archive rounds), else the smallest bestLapMs
// among the rows that carry a real lap. An exact tie pays everyone tied.
//
// Who is paid: the holder only when CLASSIFIED (status FINISHED). A car that
// set the lap and then retired gets nothing — the bonus is a reward on top of
// a result, and DNS/DNF/DSQ always score 0 here.
//
// Rows with EXPLICIT points (archived rounds scored from the official sheet)
// never get it added: that figure is what the league published, bonus and
// all. The bonus only rides on points DERIVED from the finishing position.
const MAX_LAP_MS = 1_800_000; // laps beyond 30 minutes are import artefacts
const isRealLap = (ms) => ms != null && ms > 0 && ms <= MAX_LAP_MS;

// Returns a copy of `results` with `fastestLapBonus: bonus` on each
// classification's holder(s). `manualHolders` is a Map<raceId, driverId> (or
// Map<raceId, driverId[]>, one per class) of admin-recorded holders. A bonus of 0 returns the rows untouched. Pure.
export function stampFastestLapBonus(results, bonus, manualHolders = new Map()) {
  if (!(bonus > 0) || !results?.length) return results;
  // One classification per race, and on a multi-class race per class: each
  // class has its own fastest lap (lib/raceClasses.js).
  const byRace = new Map();
  for (const r of results) {
    const key = r.raceId ?? "";
    const group = `${key}|${r.carClass || ""}`;
    if (!byRace.has(group)) byRace.set(group, { key, rows: [] });
    byRace.get(group).rows.push(r);
  }
  const holders = new Set(); // "raceKey|driverId"
  for (const { key, rows } of byRace.values()) {
    // The recorded holder(s) of the race: one id, or a list with one per class
    // on a multi-class race (lib/raceHonours.js readManualFastestLapHolders).
    const rec = manualHolders.get(key);
    const recorded = Array.isArray(rec) ? rec : rec ? [rec] : [];
    const multiClass = rows.some((r) => r.carClass);
    // A recorded holder counts for the classification they are in. In one
    // field the record stands even without a row (nothing gets paid then),
    // exactly as before classes existed.
    const own = multiClass ? recorded.filter((id) => rows.some((r) => r.driverId === id)) : recorded.slice(0, 1);
    if (own.length) {
      for (const id of own) holders.add(`${key}|${id}`);
      continue;
    }
    let best = null;
    for (const r of rows) if (isRealLap(r.bestLapMs) && (best == null || r.bestLapMs < best)) best = r.bestLapMs;
    if (best == null) continue;
    for (const r of rows) if (r.bestLapMs === best) holders.add(`${key}|${r.driverId}`);
  }
  if (!holders.size) return results;
  return results.map((r) =>
    holders.has(`${r.raceId ?? ""}|${r.driverId}`) ? { ...r, fastestLapBonus: bonus } : r
  );
}

// ---------------------------------------------------------------------------
// A ROUND'S OWN POINTS TABLE (Race.pointsTable)
// ---------------------------------------------------------------------------
// A round can pay by its own table (a double-points finale, a one-off
// format): the table is stamped onto the round's result rows as
// `racePointsTable` (every classification of the round — a sprint uses its
// round's) and getDriverResultPoints prices the DERIVED points from it
// instead of the season's table. Explicit historical points are what the
// league published and stay as they are.
//
// `tables` = Map<raceId, number[] | null>. Rows of a race without a table are
// returned untouched; a map with no table in it returns the array itself.
export function stampRacePointsTable(results, tables) {
  if (!results?.length || !tables?.size) return results;
  let any = false;
  for (const t of tables.values()) if (Array.isArray(t) && t.length) { any = true; break; }
  if (!any) return results;
  return results.map((r) => {
    const t = tables.get(r.raceId);
    return Array.isArray(t) && t.length ? { ...r, racePointsTable: t } : r;
  });
}

// The table a (stamped) result is priced by: its round's own, else the given
// season table.
export function pointsTableOf(result, fallback = DEFAULT_POINTS_TABLE) {
  const t = result?.racePointsTable;
  return Array.isArray(t) && t.length ? t : fallback;
}

// The bonus a (stamped) result actually collects: only a classified finisher
// scoring derived points. See the block above.
export function fastestLapBonusOf(result) {
  if (!(result?.fastestLapBonus > 0)) return 0;
  if (result.status && result.status !== "FINISHED") return 0;
  if (result.points !== null && result.points !== undefined) return 0;
  return result.fastestLapBonus;
}

// Points a single result actually scores in the driver standings.
// DNS / DNF / DSQ always score 0. Otherwise: explicit `points` if provided
// (historical R1-R8), else derived from finishing position by the round's
// own table where it has one (see above), else `table` — plus the
// fastest-lap bonus where the row was stamped with one.
export function getDriverResultPoints(result, table = DEFAULT_POINTS_TABLE) {
  if (result.status && result.status !== "FINISHED") return 0;
  if (result.points !== null && result.points !== undefined) return result.points;
  return getPointsForPosition(result.position, pointsTableOf(result, table)) + fastestLapBonusOf(result);
}

// Resolve the team a result counts towards: a reserve substituting for a team
// counts for that team, otherwise the team the round was stamped with, and only
// failing both the driver's team today. See lib/resultTeam.js — the same order
// decides what the race pages show, and the two must not drift apart or a round
// would be displayed under one team and scored under another.
const effectiveTeamId = resultTeamId;

// ---------------------------------------------------------------------------
// TIER 1 CONSTRUCTORS
// Sum of the actual race points of every result whose effective team is a
// Tier-1 team. No re-ranking - real finishing points are used.
// The *Contributions variant keeps the per-driver breakdown so the standings
// can apply the per-driver drop rule (each DRIVER's worst rounds don't count
// for the team they drove for in those rounds).
// ---------------------------------------------------------------------------
export function calculateT1ConstructorContributions(raceResults, drivers, teams, table = DEFAULT_POINTS_TABLE) {
  return calculateSummedConstructorContributions(raceResults, drivers, teams, table, 1);
}

// The Tier 1 rule for any tier that races in a classification of its own: the
// team gets what its drivers actually scored. Division 2 (tier 3) scores this
// way too, since its race has nobody else in it to re-rank around.
export function calculateSummedConstructorContributions(raceResults, drivers, teams, table = DEFAULT_POINTS_TABLE, tier = 1) {
  const driverById = new Map(drivers.map((d) => [d.id, d]));
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const contributions = [];

  for (const result of raceResults) {
    if (result.status === "DNS") continue;
    const teamId = effectiveTeamId(result, driverById);
    const team = teamById.get(teamId);
    if (team?.tier !== tier) continue;
    contributions.push({ driverId: result.driverId, teamId, points: getDriverResultPoints(result, table) });
  }
  return contributions;
}

export function calculateT1ConstructorPoints(raceResults, drivers, teams, table = DEFAULT_POINTS_TABLE) {
  const points = {};
  for (const c of calculateT1ConstructorContributions(raceResults, drivers, teams, table)) {
    points[c.teamId] = (points[c.teamId] || 0) + c.points;
  }
  return points;
}

// ---------------------------------------------------------------------------
// TIER 2 CONSTRUCTORS  (the critical bit)
// Only drivers whose effective team is a Tier-2 team are classified. Tier-1
// drivers AND team-less reserves are removed *entirely* — they do NOT occupy a
// slot. The remaining Tier-2 field is then re-ranked in finishing order and
// awarded points by the new rank.
//   - A reserve substituting for a Tier-2 team counts for that team (its
//     effective team is Tier 2, so it stays in the field and scores).
//   - A reserve substituting for a Tier-1 team is removed (effective Tier 1).
//   - A reserve with no team is removed (effective Tier 0) — does not score and
//     does not push anyone down.
//   - A Tier-2 non-finisher (DNS/DNF/DSQ) is removed entirely — it does NOT hold
//     a slot, so the classified cars behind it bump up and score more.
// ---------------------------------------------------------------------------
export function calculateT2ConstructorContributions(raceResults, drivers, teams, table = DEFAULT_POINTS_TABLE) {
  const driverById = new Map(drivers.map((d) => [d.id, d]));
  const teamById = new Map(teams.map((t) => [t.id, t]));

  // Re-rank field: classified Tier-2-team results only, in finishing order.
  // Every non-finisher (DNS/DNF/DSQ) and any result without a position is
  // excluded, so it does not occupy a slot in the re-rank.
  const ranked = raceResults
    .filter((r) => {
      if (r.status !== "FINISHED" || r.position == null) return false;
      return teamById.get(effectiveTeamId(r, driverById))?.tier === 2;
    })
    .sort((a, b) => a.position - b.position);

  // The fastest-lap bonus travels with the driver's points into the team's
  // column here too: it is a point the driver scored, not a slot in the
  // re-rank, so it sits on top of the re-ranked figure.
  return ranked.map((result, index) => ({
    driverId: result.driverId,
    teamId: effectiveTeamId(result, driverById),
    points: getPointsForPosition(index + 1, pointsTableOf(result, table)) + fastestLapBonusOf(result),
  }));
}

export function calculateT2ConstructorPoints(raceResults, drivers, teams, table = DEFAULT_POINTS_TABLE) {
  const points = {};
  for (const c of calculateT2ConstructorContributions(raceResults, drivers, teams, table)) {
    points[c.teamId] = (points[c.teamId] || 0) + c.points;
  }
  return points;
}

// The contribution rule each constructor table scores by: Tier 2 re-ranks its
// cars among themselves, everyone else sums what their drivers scored.
export function contributionsForTier(tier) {
  if (tier === 2) return calculateT2ConstructorContributions;
  if (tier === 1) return calculateT1ConstructorContributions;
  return (raceResults, drivers, teams, table = DEFAULT_POINTS_TABLE) =>
    calculateSummedConstructorContributions(raceResults, drivers, teams, table, tier);
}
