import { describe, it, expect } from "vitest";
import { unclaimedDrivers } from "./unclaimedDrivers.js";

const row = (id, name, seasonId, discordUserId = null) => ({ id, name, seasonId, discordUserId });
const run = (drivers, links = []) =>
  unclaimedDrivers({
    drivers,
    activeIds: new Set(["f1", "gt"]),
    knownIds: new Set(["100"]),
    byDriver: new Map(links),
  });
const ids = (list) => list.map((x) => x.driver.id);

describe("unclaimedDrivers", () => {
  it("leaves out a person whose login sits on their row in another series", () => {
    const drivers = [row("a", "ace", "f1", "100"), row("b", "ace", "gt")];
    expect(ids(run(drivers, [["a", "p1"], ["b", "p1"]]))).toEqual([]);
  });

  it("also when the login sits on an archive row", () => {
    const drivers = [row("old", "ace", "s1", "100"), row("b", "ace", "gt")];
    expect(ids(run(drivers, [["old", "p1"], ["b", "p1"]]))).toEqual([]);
  });

  it("gives the rows of one person the same key, and only those", () => {
    const list = run([row("a", "ace", "f1"), row("b", "ace", "gt"), row("c", "ace", "gt")], [["a", "p1"], ["b", "p1"]]);
    expect(list.map((x) => x.personKey)).toEqual(["p1", "p1", "row:c"]);
  });

  it("does not take a shared name for the same person", () => {
    expect(ids(run([row("a", "ace", "f1", "100"), row("b", "ace", "gt")]))).toEqual(["b"]);
  });

  it("keeps a row whose typed id nobody signs in with, and drops archive rows", () => {
    expect(ids(run([row("z", "Zed", "f1", "999"), row("a", "Ann", "gt"), row("o", "Old", "s1")]))).toEqual(["a", "z"]);
  });
});
