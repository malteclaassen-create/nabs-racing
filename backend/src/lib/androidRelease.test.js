import { describe, it, expect, vi } from "vitest";
import { parseRelease, androidRelease, publishedRelease } from "./androidRelease.js";

describe("parseRelease", () => {
  it("reads the version the app is built with", () => {
    expect(parseRelease('{ "versionCode": 3, "versionName": "1.2" }')).toEqual({ versionCode: 3, versionName: "1.2" });
  });

  it("says nothing rather than something wrong", () => {
    expect(parseRelease("")).toBe(null);
    expect(parseRelease("{")).toBe(null);
    expect(parseRelease('{ "versionCode": 0, "versionName": "1.0" }')).toBe(null);
    expect(parseRelease('{ "versionCode": 1.5, "versionName": "1.0" }')).toBe(null);
    expect(parseRelease('{ "versionCode": 2 }')).toBe(null);
  });
});

describe("androidRelease", () => {
  it("reads android/release.json from the repository", () => {
    const r = androidRelease();
    expect(r.versionCode).toBeGreaterThanOrEqual(1);
    expect(r.url.endsWith(`/android-v${r.versionName}/nabs-racing-${r.versionName}.apk`)).toBe(true);
  });
});

describe("publishedRelease", () => {
  it("names a version only once its file is there, and then stops asking", async () => {
    const missing = vi.fn(async () => ({ ok: false }));
    const down = vi.fn(async () => {
      throw new Error("no network");
    });
    const there = vi.fn(async () => ({ ok: true }));
    expect(await publishedRelease({ fetchImpl: missing, now: 0 })).toBe(null);
    expect(await publishedRelease({ fetchImpl: there, now: 1000 })).toBe(null); // too soon to look again
    expect(there).not.toHaveBeenCalled();
    expect(await publishedRelease({ fetchImpl: down, now: 40_000 })).toBe(null);
    const [a, b] = await Promise.all([1, 2].map(() => publishedRelease({ fetchImpl: there, now: 80_000 })));
    expect(a).toEqual(androidRelease());
    expect(b).toEqual(a);
    expect(await publishedRelease({ fetchImpl: down, now: 200_000 })).toEqual(a);
    expect(there).toHaveBeenCalledTimes(1);
  });
});
