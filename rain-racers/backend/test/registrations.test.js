import { describe, it, expect } from "vitest";
import { parseSteamId, cleanRegistration, canRegister, matchesFor, planApproval } from "../src/lib/registrations.js";

const A = "76561198000000001";
const B = "76561198000000002";
const reg = { userId: 7, name: "Ann", number: 12, country: "DE", steamGuid: A };
const driver = (o) => ({ id: 1, name: "Ann", number: null, country: null, steamGuid: null, userId: null, ...o });

describe("registration form", () => {
  it("reads a Steam id or the profile address with it", () => {
    expect(parseSteamId(` ${A} `)).toBe(A);
    expect(parseSteamId(`https://steamcommunity.com/profiles/${A}/`)).toBe(A);
    expect(parseSteamId("https://steamcommunity.com/id/ann")).toBeNull();
    expect(parseSteamId("12345")).toBeNull();
  });
  it("cleans the fields and refuses wrong ones", () => {
    expect(cleanRegistration({ name: " Ann \n Lee ", number: "7", country: "de", steamId: A })).toEqual({ name: "Ann Lee", number: 7, country: "DE", steamGuid: A });
    expect(cleanRegistration({ name: "Ann", number: "", steamId: A })).toMatchObject({ number: null, country: null });
    for (const bad of [{ name: "A" }, { number: "1000" }, { number: "-1" }, { country: "Germany" }, { steamId: "1" }]) {
      expect(() => cleanRegistration({ name: "Ann", steamId: A, ...bad })).toThrow();
    }
  });
  it("is for members without a driver or without a Steam id", () => {
    expect(canRegister({ driver: null })).toBe(true);
    expect(canRegister({ driver: driver({}) })).toBe(true);
    expect(canRegister({ driver: driver({ steamGuid: A }) })).toBe(false);
  });
});

describe("confirming", () => {
  it("creates a new driver", () => {
    expect(planApproval(reg, [])).toEqual({ driverId: null, data: { name: "Ann", number: 12, country: "DE", steamGuid: A, userId: 7 } });
  });
  it("finds the driver by Steam id and keeps what the league has", () => {
    const known = driver({ name: "Annie", number: 5, steamGuid: A });
    expect(planApproval(reg, [known])).toEqual({ driverId: 1, data: { userId: 7, steamGuid: A, number: 5, country: "DE" } });
  });
  it("only suggests a driver of the same name", () => {
    expect(matchesFor(reg, [driver({ name: "ann" })])).toMatchObject([{ by: "name" }]);
    expect(planApproval(reg, [driver({})]).driverId).toBeNull();
    expect(planApproval(reg, [driver({})], 1).driverId).toBe(1);
  });
  it("never takes a driver or a Steam id from someone else", () => {
    expect(() => planApproval(reg, [driver({ steamGuid: A, userId: 8 })])).toThrow(/another Discord account/);
    expect(() => planApproval(reg, [driver({ steamGuid: B })], 1)).toThrow(/another Steam id/);
    expect(() => planApproval(reg, [driver({ userId: 7 }), driver({ id: 2, name: "Bob", steamGuid: A })])).toThrow(/Bob already has/);
  });
});
