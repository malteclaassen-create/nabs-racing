import { test } from "node:test";
import assert from "node:assert/strict";
import { raceClassesOf, classTabs, shownClass, classSlice, NO_CLASS } from "./raceClasses.mjs";

const race = { id: "lm", carClasses: ["GTP", "GT3"], fastestLapDriverIds: ["b", "x"] };
const rows = [
  { driverId: "a", carClass: "GTP", position: 1 },
  { driverId: "b", carClass: "GTP", position: 2 },
  { driverId: "x", carClass: "GT3", position: 1 },
  { driverId: "y", carClass: "GT3", position: 2 },
];

test("a race in one field has no classes and is shown whole", () => {
  assert.equal(raceClassesOf({ carClasses: null }), null);
  assert.equal(raceClassesOf({ carClasses: ["GT3"] }), null);
  assert.deepEqual(classTabs({}, rows), []);
  assert.equal(shownClass({}, rows, "GT3"), null);
  const plain = { id: "r1", fastestLapDriverId: "a" };
  assert.deepEqual(classSlice(plain, rows, null), { race: plain, results: rows });
});

test("one tab per class with results, fastest class first", () => {
  assert.deepEqual(classTabs(race, rows), ["GTP", "GT3"]);
  assert.deepEqual(classTabs(race, rows.slice(0, 2)), ["GTP"]);
  assert.equal(shownClass(race, rows, null), "GTP");
  assert.equal(shownClass(race, rows, "GT3"), "GT3");
  assert.equal(shownClass(race, rows, "LMP2"), "GTP");
});

test("rows nobody put in a class get a tab of their own", () => {
  const loose = [...rows, { driverId: "z", carClass: null, position: 3 }];
  assert.deepEqual(classTabs(race, loose), ["GTP", "GT3", NO_CLASS]);
  assert.deepEqual(classSlice(race, loose, NO_CLASS).results.map((r) => r.driverId), ["z"]);
});

test("a class slice has only its rows and its own fastest lap holder", () => {
  const gt3 = classSlice(race, rows, "GT3");
  assert.deepEqual(gt3.results.map((r) => r.driverId), ["x", "y"]);
  assert.equal(gt3.race.fastestLapDriverId, "x");
  const gtp = classSlice(race, rows, "GTP");
  assert.equal(gtp.race.fastestLapDriverId, "b");
  const none = classSlice({ ...race, fastestLapDriverIds: [] }, rows, "GT3");
  assert.equal(none.race.fastestLapDriverId, null);
});
