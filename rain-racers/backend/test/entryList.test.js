import { describe, it, expect } from "vitest";
import { buildEntryList, iniValue, skinList } from "../src/lib/entryList.js";

const guid = (n) => `7656119${String(n).padStart(10, "0")}`;
const driver = (id, name, extra = {}) => ({ id, name, number: null, steamGuid: guid(id), ...extra });
const entry = (d, extra = {}) => ({ driverId: d.id, driver: d, number: null, acSkin: null, ...extra });
const signup = (d, status, minute = 0) => ({ status, updatedAt: new Date(2027, 0, 1, 12, minute), user: { name: d?.name ?? "Someone", driver: d } });
const ann = driver(1, "Ann");
const bob = driver(2, "Bob");
const cat = driver(3, "Cat");
const gus = driver(4, "Gus");
const season = { acCar: "praga_r1", acSkins: "red, blue", acSlots: null };
const build = (o = {}) => buildEntryList({ season, race: {}, entries: [entry(ann), entry(bob), entry(cat)], signups: [], ballast: { drivers: [] }, ...o });
const names = (list) => list.map((c) => c.name);

describe("entry list", () => {
  it("writes one block per driver, numbered from 0", () => {
    const out = build({
      signups: [signup(ann, "in")],
      teamOf: () => "Rain",
      ballast: { drivers: [{ driver: { id: 1 }, kg: 30, restrictor: 5 }] },
    });
    expect(out.ini).toBe(
      `[CAR_0]\nMODEL=praga_r1\nSKIN=red\nSPECTATOR_MODE=0\nDRIVERNAME=Ann\nTEAM=Rain\nGUID=${guid(1)}\nBALLAST=30\nRESTRICTOR=5\n`,
    );
  });

  it("takes only the yes answers, or everyone who did not say no", () => {
    const signups = [signup(ann, "in"), signup(bob, "out")];
    expect(names(build({ signups }).cars)).toEqual(["Ann"]);
    expect(names(build({ signups, mode: "open" }).cars)).toEqual(["Ann", "Cat"]);
  });

  it("gives the season's drivers the places before guests, earlier answers first", () => {
    const signups = [signup(gus, "in", 0), signup(cat, "in", 1), signup(ann, "in", 2)];
    const out = build({ signups, season: { ...season, acSlots: 1 } });
    expect(names(out.cars)).toEqual(["Cat"]);
    expect(names(out.waiting)).toEqual(["Ann", "Gus"]);
  });

  it("leaves out and names drivers without a valid Steam id and accounts without a driver", () => {
    const bad = driver(1, "Ann", { steamGuid: "123" });
    const out = build({ entries: [entry(bad)], signups: [signup(bad, "in"), signup(null, "in")] });
    expect(out.cars).toEqual([]);
    expect(out.ini).toBeNull();
    expect(names(out.missingSteamId)).toEqual(["Ann"]);
    expect(out.unlinked).toEqual([{ name: "Someone" }]);
  });

  it("hands out the free skins around the drivers' own", () => {
    const out = build({ entries: [entry(ann), entry(bob, { acSkin: "red" }), entry(cat)], mode: "open" });
    expect(out.cars.map((c) => c.skin)).toEqual(["blue", "red", "blue"]);
  });

  it("does not use the season's skins on a round with another car", () => {
    const out = build({ race: { acCar: "miata" }, entries: [entry(ann, { acSkin: "red" })], mode: "open" });
    expect(out.car).toBe("miata");
    expect(names(out.withoutSkin)).toEqual(["Ann"]);
  });

  it("gives no file without a car", () => {
    expect(build({ season: {}, mode: "open" }).ini).toBeNull();
  });

  it("keeps a name from breaking the file", () => {
    expect(iniValue("Eve\nGUID=1;[x]")).toBe("Eve GUID 1 x");
    expect(skinList("a, b\n c,,")).toEqual(["a", "b", "c"]);
  });
});
