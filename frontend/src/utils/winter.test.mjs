import { test } from "node:test";
import assert from "node:assert/strict";
import { isWinterTime, snowOnPath, flakeCount } from "./winter.mjs";

test("winter runs from 1 December to 6 January", () => {
  assert.equal(isWinterTime(new Date(2026, 10, 30, 23, 59)), false);
  assert.equal(isWinterTime(new Date(2026, 11, 1, 0, 0)), true);
  assert.equal(isWinterTime(new Date(2026, 11, 24)), true);
  assert.equal(isWinterTime(new Date(2026, 11, 31, 23, 59)), true);
  assert.equal(isWinterTime(new Date(2027, 0, 1)), true);
  assert.equal(isWinterTime(new Date(2027, 0, 6, 23, 59)), true);
  assert.equal(isWinterTime(new Date(2027, 0, 7, 0, 0)), false);
  assert.equal(isWinterTime(new Date(2027, 6, 15)), false);
});

test("no snow on the live page or the cockpit, with or without a series in the address", () => {
  assert.equal(snowOnPath("/"), true);
  assert.equal(snowOnPath("/s/gt3"), true);
  assert.equal(snowOnPath("/s/gt3/drivers"), true);
  assert.equal(snowOnPath("/live"), false);
  assert.equal(snowOnPath("/s/gt3/live"), false);
  assert.equal(snowOnPath("/cockpit"), false);
  assert.equal(snowOnPath("/liveries"), true);
});

test("phones get fewer flakes than wide screens", () => {
  assert.equal(flakeCount(390, 844), 21);
  assert.equal(flakeCount(1920, 1080), 90);
  assert.ok(flakeCount(390, 2000) <= 35);
  assert.ok(flakeCount(200, 200) >= 12);
});
