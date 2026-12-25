import { describe, it, expect } from "vitest";
import { signupClosesAt, signupClosed } from "../src/lib/signups.js";
import { cleanSettings, DEFAULTS } from "../src/lib/settings.js";

const race = { startsAt: "2027-01-13T19:00:00.000Z" };
const at = (t) => new Date(`2027-01-13T${t}Z`).getTime();

describe("sign-up closing time", () => {
  it("is 2 hours before the start by default", () => {
    expect(DEFAULTS.signupCloseHours).toBe(2);
    expect(signupClosesAt(race, 2).toISOString()).toBe("2027-01-13T17:00:00.000Z");
    expect(signupClosed(race, 2, at("16:59:59"))).toBe(false);
    expect(signupClosed(race, 2, at("17:00:00"))).toBe(true);
  });
  it("takes 0 (open until the start) and refuses nonsense", () => {
    expect(cleanSettings({ signupCloseHours: "0" }).signupCloseHours).toBe(0);
    expect(cleanSettings({ signupCloseHours: "1.5" }).signupCloseHours).toBe(1.5);
    expect(cleanSettings({ signupCloseHours: "" }).signupCloseHours).toBe(2);
    expect(cleanSettings({ signupCloseHours: "-1" }).signupCloseHours).toBe(2);
    expect(cleanSettings({ signupCloseHours: "500" }).signupCloseHours).toBe(2);
  });
});
