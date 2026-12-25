import { describe, it, expect } from "vitest";
import { readPrefs, cleanPrefs, MEMBER_DEFAULTS } from "../src/lib/memberPrefs.js";

describe("member settings", () => {
  it("fills in the defaults", () => {
    expect(readPrefs(null)).toEqual(MEMBER_DEFAULTS);
    expect(readPrefs("not json")).toEqual(MEMBER_DEFAULTS);
    expect(readPrefs('{"clock":"12h"}').clock).toBe("12h");
  });

  it("drops stored values that are no longer allowed", () => {
    expect(readPrefs('{"clock":"13h","motion":"calm"}')).toEqual({ ...MEMBER_DEFAULTS, motion: "calm" });
  });

  it("checks what is sent", () => {
    expect(cleanPrefs({ backgroundRain: "off", homeSeries: "fis", junk: 1 })).toEqual({ prefs: { backgroundRain: "off", homeSeries: "fis" } });
    expect(cleanPrefs({ pageTransition: null }).prefs).toEqual({ pageTransition: null });
    expect(cleanPrefs({ pageTransition: "explode" }).error).toBeTruthy();
    expect(cleanPrefs({ homeSeries: "../x" }).error).toBeTruthy();
  });
});
