// ---------------------------------------------------------------------------
// Shared cars (driver swap). An endurance race with driver changes puts two
// people in one car, and the AC result file has ONE row for that car. The row
// stays the first driver's RaceResult; the second driver rides on it in
// RaceResult.coDriverId (migration result_co_driver, ensureAppSchema).
//
// Two jobs here:
//   * suggestCoDriver: at import, who else drove this car. The file says it
//     in up to three places — the car's GuidsList, the laps driven in that car
//     under another Steam id, and the joined name ("Rikkoz, DanielJ").
//   * readCoDrivers: the stored co-driver of each result, read raw so it works
//     whether or not the generated client knows the column yet.
// ---------------------------------------------------------------------------

// "Rikkoz, DanielJ" / "A / B" / "A & B" / "A; B" -> ["Rikkoz", "DanielJ"].
// A name without a separator is one person: [] (nothing to split).
export function splitSharedName(name) {
  const parts = String(name || "")
    .split(/\s*[,;/&+]\s*|\s+and\s+/i)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length >= 2 ? parts : [];
}

// Every Steam id the file ties to this result row's car, the row's own first.
export function carGuidsOf(json, r) {
  const own = String(r?.DriverGuid || "")
    .split(";")
    .map((g) => g.trim())
    .filter(Boolean);
  const out = new Set(own);
  const carId = r?.CarId;
  for (const c of Array.isArray(json?.Cars) ? json.Cars : []) {
    const listed = [c?.Driver?.Guid, ...(Array.isArray(c?.Driver?.GuidsList) ? c.Driver.GuidsList : [])]
      .filter(Boolean)
      .map(String);
    const sameCar = carId != null ? c?.CarId === carId : own.some((g) => listed.includes(g));
    if (sameCar) for (const g of listed) for (const p of g.split(";")) if (p.trim()) out.add(p.trim());
  }
  if (carId != null) {
    for (const lp of Array.isArray(json?.Laps) ? json.Laps : []) {
      if (lp?.CarId === carId && lp?.DriverGuid) out.add(String(lp.DriverGuid));
    }
  }
  return [...out];
}

// Who shared this car with `primaryId`. Steam id first (certain), then a name
// part of a joined entry name (a guess the admin sees as one). Returns
// { coDriverId, coMatchedBy } or nulls. `score(name, driver)` is the import's
// own fuzzy name match, so both pickers judge names the same way.
export function suggestCoDriver({ json, r, drivers, primaryId, score, minScore = 0.55 }) {
  const none = { coDriverId: null, coMatchedBy: null };
  const guids = carGuidsOf(json, r);
  for (const g of guids) {
    const d = drivers.find((x) => x.steamId && x.steamId === g);
    if (d && d.id !== primaryId) return { coDriverId: d.id, coMatchedBy: "steam" };
  }
  const parts = splitSharedName(r?.DriverName);
  if (!parts.length) return none;
  // The row's own driver takes the part that fits them best; the co-driver is
  // the best fit for one of the others.
  const primary = drivers.find((d) => d.id === primaryId);
  let ownPart = -1;
  if (primary) {
    let best = -1;
    parts.forEach((p, i) => {
      const s = score(p, primary);
      if (s > best) (best = s), (ownPart = i);
    });
  }
  let pick = null;
  parts.forEach((p, i) => {
    if (i === ownPart) return;
    for (const d of drivers) {
      if (d.id === primaryId) continue;
      const s = score(p, d);
      if (s >= minScore && (!pick || s > pick.s)) pick = { d, s };
    }
  });
  return pick ? { coDriverId: pick.d.id, coMatchedBy: "name" } : none;
}

// raceId[] -> Map(raceId -> Map(driverId -> coDriverId)), only rows that
// have one. Empty when the column is not there yet.
export async function readCoDrivers(prisma, raceIds) {
  const out = new Map();
  const ids = [...new Set((raceIds || []).filter(Boolean))];
  if (!ids.length) return out;
  try {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT "raceId", "driverId", "coDriverId" FROM "RaceResult" WHERE "coDriverId" IS NOT NULL AND "raceId" IN (${ids
        .map(() => "?")
        .join(", ")})`,
      ...ids
    );
    for (const row of rows) {
      if (!out.has(row.raceId)) out.set(row.raceId, new Map());
      out.get(row.raceId).set(row.driverId, row.coDriverId);
    }
  } catch {
    /* column missing pre-migration */
  }
  return out;
}

// The shared cars a set of drivers sat in as the SECOND driver:
// [{ raceId, driverId (the car's own driver), coDriverId }].
export async function readCoDrivesOf(prisma, driverIds) {
  const ids = [...new Set((driverIds || []).filter(Boolean))];
  if (!ids.length) return [];
  try {
    return await prisma.$queryRawUnsafe(
      `SELECT "raceId", "driverId", "coDriverId" FROM "RaceResult" WHERE "coDriverId" IN (${ids.map(() => "?").join(", ")})`,
      ...ids
    );
  } catch {
    return [];
  }
}
