import { describe, it, expect } from "vitest";
import { mentionedIn } from "./newsMentions.js";

const DRIVERS = [
  { name: "Takoda", driverId: "d1" },
  { name: "Will", driverId: "d2" },
  { name: "Max Power", driverId: "d3" },
  { name: "Max", driverId: "d4" },
  { name: "13bot", driverId: "d5" },
];
const ids = (text) => mentionedIn(text, DRIVERS).map((d) => d.driverId);

describe("mentionedIn", () => {
  it("finds a name whatever the capitals, each driver once", () => {
    expect(ids("Pole for TAKODA. **Takoda** again, then 13BOT.")).toEqual(["d1", "d5"]);
  });

  it("takes whole words only, and a lowercase everyday word is no name", () => {
    expect(ids("Takodas car will hold")).toEqual([]);
    expect(ids("Then Will took the lead")).toEqual(["d2"]);
    expect(ids("13bot on pole")).toEqual(["d5"]);
  });

  it("the longer name is the one meant", () => {
    expect(ids("Max Power won")).toEqual(["d3"]);
    expect(ids("Max Power beat Max")).toEqual(["d3", "d4"]);
  });

  it("copes with dashes, slashes, braces and bars in a name", () => {
    const odd = [{ name: "SDH-M ~ Adamike99" }, { name: "{HAPPY} VHP" }, { name: "James Quinn || 12 ||" }, { name: "#14-Kaffol" }, { name: "a/b" }];
    expect(mentionedIn("SDH-M ~ Adamike99, {HAPPY} VHP, James Quinn || 12 ||, #14-Kaffol and a/b", odd).length).toBe(5);
  });

  it("is empty without text or names", () => {
    expect(mentionedIn("", DRIVERS)).toEqual([]);
    expect(mentionedIn("Takoda", [])).toEqual([]);
    expect(mentionedIn(null, null)).toEqual([]);
  });
});
