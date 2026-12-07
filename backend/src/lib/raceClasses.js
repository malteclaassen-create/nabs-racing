// ---------------------------------------------------------------------------
// Car classes of one race: a multi-class special event like Le Mans with GTP
// and GT3 on track together.
//
// An admin switches it on per race by naming the classes (Race.carClasses, a
// JSON list such as ["GTP", "GT3"], fastest class first). Each result then
// carries the class its car ran in (RaceResult.carClass). Everything that
// classifies a race (pointsCalculator.classifyResults) does it per class: a
// class has its own P1, its own podium and its own points, and a car only ever
// races the cars of its own class for a position. Off (null) is every race
// there has ever been: one field, exactly as before.
//
// Both columns are raw-SQL managed (ensureAppSchema, migration race_classes)
// like the other late columns, so every write goes through here.
// ---------------------------------------------------------------------------

export const MAX_CLASSES = 6;
export const MAX_CLASS_LENGTH = 16;

// Validate what an admin typed: a list, or a comma-separated text ("GTP, GT3").
// Returns { ok: false } when the key was left off (leave the race alone),
// { ok: true, value } with value = the list or null (one field), or { error }.
export function parseRaceClasses(raw) {
  if (raw === undefined) return { ok: false };
  if (raw === null) return { ok: true, value: null };
  const parts = Array.isArray(raw) ? raw : String(raw).split(",");
  const list = [];
  const seen = new Set();
  for (const p of parts) {
    const name = String(p ?? "").replace(/\s+/g, " ").trim();
    if (!name) continue;
    if (name.length > MAX_CLASS_LENGTH) {
      return { error: `A class name can be at most ${MAX_CLASS_LENGTH} characters ("${name}")` };
    }
    const key = name.toLowerCase();
    if (seen.has(key)) return { error: `The class "${name}" is named twice` };
    seen.add(key);
    list.push(name);
  }
  if (!list.length) return { ok: true, value: null };
  if (list.length === 1) return { error: "Name at least two classes, or leave the field empty for one field" };
  if (list.length > MAX_CLASSES) return { error: `At most ${MAX_CLASSES} classes per race` };
  return { ok: true, value: list };
}

// A stored list, read back. Anything that is not a list of two or more names
// counts as one field.
export function parseStoredClasses(text) {
  if (!text) return null;
  try {
    const list = JSON.parse(text);
    if (!Array.isArray(list)) return null;
    const clean = list.map((c) => String(c ?? "").trim()).filter(Boolean);
    return clean.length >= 2 ? clean : null;
  } catch {
    return null;
  }
}

// The race's own spelling of a class a result row or an editor sent ("gt3" ->
// "GT3"), or null when the race has no such class.
export function matchClass(name, classes) {
  if (name == null || !Array.isArray(classes)) return null;
  const key = String(name).trim().toLowerCase();
  if (!key) return null;
  return classes.find((c) => c.toLowerCase() === key) || null;
}

// Map raceId -> class list for the given races; races in one field are absent.
export async function readRaceClasses(prisma, raceIds) {
  const ids = [...new Set((raceIds || []).filter(Boolean))];
  const out = new Map();
  if (!ids.length) return out;
  try {
    const ph = ids.map(() => "?").join(",");
    const rows = await prisma.$queryRawUnsafe(
      `SELECT "id", "carClasses" FROM "Race" WHERE "carClasses" IS NOT NULL AND "id" IN (${ph})`,
      ...ids
    );
    for (const r of rows) {
      const list = parseStoredClasses(r.carClasses);
      if (list) out.set(r.id, list);
    }
  } catch {
    /* column missing pre-migration: one field everywhere */
  }
  return out;
}

// Map driverId -> class for one race's stored results (rows without a class
// are absent).
export async function readResultClasses(prisma, raceId) {
  const out = new Map();
  if (!raceId) return out;
  try {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT "driverId", "carClass" FROM "RaceResult" WHERE "raceId" = ? AND "carClass" IS NOT NULL`,
      raceId
    );
    for (const r of rows) if (r.carClass) out.set(r.driverId, r.carClass);
  } catch {
    /* column missing pre-migration */
  }
  return out;
}

// Set (or clear) a race's classes. A result whose class the race no longer
// has goes back to no class, so a class that was renamed or removed cannot
// keep splitting the classification where nobody can see it. Turning the
// setting off clears them all: the race is one field again.
export async function writeRaceClasses(prisma, raceId, list) {
  const value = Array.isArray(list) && list.length >= 2 ? list : null;
  await prisma.$executeRawUnsafe(
    `UPDATE "Race" SET "carClasses" = ? WHERE "id" = ?`,
    value ? JSON.stringify(value) : null,
    raceId
  );
  const stored = await readResultClasses(prisma, raceId);
  for (const [driverId, cls] of stored) {
    const kept = matchClass(cls, value);
    if (kept === cls) continue;
    await prisma.$executeRawUnsafe(
      `UPDATE "RaceResult" SET "carClass" = ? WHERE "raceId" = ? AND "driverId" = ?`,
      kept,
      raceId,
      driverId
    );
  }
  return value;
}

// Order rows by their class, in the race's own order (fastest class first),
// rows without a class last. Stable inside a class, so whatever order the
// caller had (finishing order) stays.
export function sortByClass(rows, classes) {
  if (!Array.isArray(classes) || !classes.length) return rows;
  const rank = (r) => {
    const i = classes.indexOf(r.carClass);
    return i === -1 ? classes.length : i;
  };
  return rows
    .map((r, i) => [r, i])
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1])
    .map(([r]) => r);
}
