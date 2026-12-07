// ---------------------------------------------------------------------------
// A multi-class race on the results page (backend lib/raceClasses.js): the
// race names its classes (race.carClasses, fastest first) and every result
// row its class (carClass), with `position` already counted inside the class.
// The page shows one class at a time; these helpers cut the race down to the
// class that is shown, so the table, the facts and the podium work on it as if
// it were a race of its own.
// ---------------------------------------------------------------------------

// The label of the tab that collects rows nobody has put in a class yet.
export const NO_CLASS = "No class";

// The race's classes, or null for a race in one field.
export function raceClassesOf(race) {
  const list = race?.carClasses;
  return Array.isArray(list) && list.length >= 2 ? list : null;
}

// The tabs to offer: the race's classes that have rows, in the race's order,
// plus one for rows without a class while there are any. Empty for one field.
export function classTabs(race, results) {
  const classes = raceClassesOf(race);
  if (!classes) return [];
  const rows = results || [];
  const tabs = classes.filter((c) => rows.some((r) => r.carClass === c));
  if (rows.some((r) => !classes.includes(r.carClass))) tabs.push(NO_CLASS);
  return tabs.length ? tabs : [classes[0]];
}

// The class actually shown: the picked one while the race has it, else the
// first tab.
export function shownClass(race, results, picked) {
  const tabs = classTabs(race, results);
  if (!tabs.length) return null;
  return tabs.includes(picked) ? picked : tabs[0];
}

// { race, results } for one class: only its rows, and the race's recorded
// fastest lap holder for that class (one per class on such a race). A race in
// one field comes back as it was.
export function classSlice(race, results, cls) {
  const classes = raceClassesOf(race);
  if (!classes || !cls) return { race, results };
  const rows = (results || []).filter((r) =>
    cls === NO_CLASS ? !classes.includes(r.carClass) : r.carClass === cls
  );
  const ids = Array.isArray(race.fastestLapDriverIds)
    ? race.fastestLapDriverIds
    : race.fastestLapDriverId
      ? [race.fastestLapDriverId]
      : [];
  const fl = ids.find((id) => rows.some((r) => r.driverId === id)) || null;
  return { race: { ...race, fastestLapDriverId: fl }, results: rows };
}
