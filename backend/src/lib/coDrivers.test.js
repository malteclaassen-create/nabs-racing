import { it as test, expect } from "vitest";
import { splitSharedName, carGuidsOf, suggestCoDriver } from "./coDrivers.js";
import { parseAcRaceJson } from "../services/acJsonParser.js";

const drivers = [
  { id: "rik", name: "Rikkoz", discordName: "rikkoz", steamId: "S_RIK" },
  { id: "dan", name: "DanielJ", discordName: "danielj", steamId: null },
  { id: "ale", name: "Aleks", discordName: "aleks", steamId: "S_ALE" },
  { id: "svr", name: "SVR", discordName: "svr", steamId: "S_SVR" },
];

test("splitSharedName splits joined entry names, leaves single names alone", () => {
  expect(splitSharedName("Rikkoz, DanielJ")).toEqual(["Rikkoz", "DanielJ"]);
  expect(splitSharedName("A / B")).toEqual(["A", "B"]);
  expect(splitSharedName("Max Verstappen")).toEqual([]);
});

test("carGuidsOf collects the car's GuidsList and the laps driven in it", () => {
  const json = {
    Cars: [{ CarId: 3, Driver: { Guid: "S_ALE", GuidsList: ["S_ALE", "S_SVR"] } }],
    Laps: [{ CarId: 3, DriverGuid: "S_X" }, { CarId: 4, DriverGuid: "S_Y" }],
  };
  expect(carGuidsOf(json, { CarId: 3, DriverGuid: "S_ALE" }).sort()).toEqual(["S_ALE", "S_SVR", "S_X"]);
});

test("the import suggests the co-driver by Steam id, else by the joined name", () => {
  const json = {
    Type: "RACE",
    Cars: [
      { CarId: 0, Driver: { Name: "Rikkoz, DanielJ", Guid: "S_RIK" } },
      { CarId: 1, Driver: { Name: "Aleks, SVR", Guid: "S_ALE", GuidsList: ["S_ALE", "S_SVR"] } },
      { CarId: 2, Driver: { Name: "Nobody", Guid: "S_NOB" } },
    ],
    Laps: [],
    Events: [],
    Result: [
      { DriverName: "Rikkoz, DanielJ", DriverGuid: "S_RIK", CarId: 0, TotalTime: 100, NumLaps: 10 },
      { DriverName: "Aleks, SVR", DriverGuid: "S_ALE", CarId: 1, TotalTime: 101, NumLaps: 10 },
      { DriverName: "Nobody", DriverGuid: "S_NOB", CarId: 2, TotalTime: 102, NumLaps: 10 },
    ],
  };
  const { entries } = parseAcRaceJson(json, drivers);
  expect(entries[0].suggestedDriverId).toBe("rik");
  expect(entries[0].suggestedCoDriverId).toBe("dan");
  expect(entries[0].coMatchedBy).toBe("name");
  expect(entries[1].suggestedDriverId).toBe("ale");
  expect(entries[1].suggestedCoDriverId).toBe("svr");
  expect(entries[1].coMatchedBy).toBe("steam");
  expect(entries[2].suggestedCoDriverId).toBe(null);
  // The shared car's distance is the car's, not one driver's share of it.
  expect(entries[1].laps).toBe(10);
});

test("suggestCoDriver never picks the row's own driver", () => {
  const r = { DriverName: "Rikkoz, Rikkoz", DriverGuid: "S_RIK" };
  const co = suggestCoDriver({ json: {}, r, drivers, primaryId: "rik", score: () => 1 });
  expect(co.coDriverId).not.toBe("rik");
});
