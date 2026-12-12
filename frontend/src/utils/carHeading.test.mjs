import test from "node:test";
import assert from "node:assert/strict";
import { headingTo, travelHeading } from "./carHeading.mjs";

test("the car turns through the nearest angle across the start of a new revolution", () => {
  assert.equal(headingTo(179, -179), 181);
  assert.equal(headingTo(-178, 179), -181);
  assert.equal(headingTo(719, 1), 721);
  assert.equal(headingTo(undefined, 56), 56);
});

test("in map coordinates positive Y points down and a stationary car has no new heading", () => {
  const pos = { x: 2, y: 1 };
  assert.equal(travelHeading(pos, { x: 2, y: 2 }), 90);
  assert.equal(travelHeading(pos, { x: 3, y: 1 }), 0);
  assert.equal(travelHeading(pos, { x: 3, y: 0 }), -45);
  assert.equal(travelHeading(pos, pos), undefined);
});
