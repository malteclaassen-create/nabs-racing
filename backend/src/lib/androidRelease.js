// ---------------------------------------------------------------------------
// The Android app as a download (the APK), outside the Play Store.
//
// The app's version is android/release.json. The app is built from it (the
// Gradle build reads it), the release workflow (.github/workflows/android.yml)
// publishes the APK as a GitHub release named after it, and this file reads it
// to tell an app on a phone whether there is a newer one. The site and the APK
// come out of the same merge to main, but the release follows the deploy by the
// few minutes the build takes, or not at all when the build fails. So the new
// version is only named once its file is really there (publishedRelease).
//
// The APK itself is served by GitHub, not by this server: the repository is
// public, its releases are free to download, and the file never has to be
// copied onto the server. /android.apk is the short address to hand out.
// ---------------------------------------------------------------------------
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RELEASE_FILE = join(dirname(fileURLToPath(import.meta.url)), "../../../android/release.json");

const RELEASES = "https://github.com/malteclaassen-create/nabs-racing/releases";

// Where the workflow puts it. The version is in the file's name, so that a phone's
// download folder shows which one is which.
export const apkUrl = ({ versionName }) => `${RELEASES}/download/android-v${versionName}/nabs-racing-${versionName}.apk`;

// The newest one that is out, whichever that is: "latest" is GitHub's own pointer
// to it, and every release carries the file under this plain name as well.
export const APK_URL = process.env.ANDROID_APK_URL || `${RELEASES}/latest/download/nabs-racing.apk`;

// { versionCode, versionName } from the file's text, or null when it is not a
// version (a missing or broken file must not take a page down).
export function parseRelease(text) {
  try {
    const j = JSON.parse(text);
    const versionCode = Number(j?.versionCode);
    const versionName = typeof j?.versionName === "string" ? j.versionName.trim() : "";
    if (!Number.isInteger(versionCode) || versionCode < 1 || !versionName) return null;
    return { versionCode, versionName };
  } catch {
    return null;
  }
}

let cached;

// The file only changes with a deploy, so it is read once.
export function androidRelease() {
  if (cached === undefined) {
    try {
      cached = parseRelease(readFileSync(RELEASE_FILE, "utf8"));
    } catch {
      cached = null;
    }
  }
  return cached ? { ...cached, url: process.env.ANDROID_APK_URL || apkUrl(cached) } : null;
}

const LOOK_AGAIN_MS = 30_000;
let out = null; // the release, once its file was seen
let looked = -Infinity;
let looking = null;

// androidRelease(), but only when its file can be downloaded; null until then. A
// file that was there once stays there, so after that nobody is asked again.
export async function publishedRelease({ fetchImpl = fetch, now = Date.now() } = {}) {
  const release = androidRelease();
  if (!release || process.env.ANDROID_APK_URL) return release;
  if (out) return out;
  if (looking) return looking;
  if (now - looked < LOOK_AGAIN_MS) return null;
  looked = now;
  looking = fetchImpl(release.url, { method: "HEAD", signal: AbortSignal.timeout(4000) })
    .then((r) => (out = r.ok ? release : null))
    .catch(() => null)
    .finally(() => {
      looking = null;
    });
  return looking;
}
