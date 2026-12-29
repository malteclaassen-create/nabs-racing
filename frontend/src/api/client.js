// Tiny fetch wrapper for the NABS API. In dev, Vite proxies /api -> :4000.
const BASE = import.meta.env.VITE_API_BASE || "";

const TOKEN_KEY = "nabs_admin_token";

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}
export function setToken(t) {
  if (t) localStorage.setItem(TOKEN_KEY, t);
  else localStorage.removeItem(TOKEN_KEY);
  // Auth changed: let listeners (e.g. the season list, which shows private
  // seasons only to admins) refetch so admin-only data appears/disappears
  // without a manual page reload.
  if (typeof window !== "undefined") window.dispatchEvent(new Event("nabs-auth"));
}

// Absolute URL for an API path, honouring VITE_API_BASE. Needed for direct
// browser navigations (e.g. file downloads) where a bare "/api/..." path would
// otherwise resolve against the frontend origin — fine when the frontend and API
// share an origin (the default: Vite proxy / reverse proxy), but wrong if the API
// is hosted on a separate origin.
export function withApiBase(path) {
  return `${BASE}${path}`;
}

// An attachment's bytes, fetched with the caller's own session and handed back
// as a blob: URL. The endpoint is behind the thread's read check and needs an
// Authorization header, which an <img> cannot send — so the picture is loaded
// here and rendered from memory. Nothing that is copied out of the page is a
// working link to somebody else's private thread.
//
// `admin` picks the stewards' route: their PIN token carries no Discord id, so
// the member endpoint would turn them away.
// The signed-in member's own Discord id, for "is this message mine". Reads the
// same stored profile the nav chip does; null when signed out or PIN-only.
export function myDiscordId() {
  try {
    return JSON.parse(localStorage.getItem("nabs_user") || "null")?.discordId || null;
  } catch {
    return null;
  }
}

// The track map's bytes, behind the same admin gate as everything else here.
// An <image> element cannot carry an Authorization header, so the PNG is
// fetched with the caller's token and handed back as a blob: URL — the same
// trick report attachments use one function down.
export async function telemetryTrackMapUrl(path) {
  const token = adminAuthToken();
  // `path` arrives from the endpoint already rooted at /api — unlike
  // reportFileUrl below, which is handed the part after it. Prefixing again
  // asked the server for /api/api/… and got a 404 that looked, from the page,
  // exactly like "this track has no map".
  const res = await fetch(withApiBase(path), {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) return null;
  return URL.createObjectURL(await res.blob());
}

export async function reportFileUrl(file, admin = false) {
  const path = admin
    ? `/admin/reports/${file.reportId}/files/${file.id}`
    : `/reports/${file.reportId}/files/${file.id}`;
  const token = admin ? adminAuthToken() : localStorage.getItem(USER_TOKEN_KEY);
  const res = await fetch(`${BASE}/api${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new Error("Could not load that file");
  return URL.createObjectURL(await res.blob());
}

// A picture from a feedback thread, the same way: fetched with the session and
// handed back as a blob: URL, so nothing copied out of the page is a working
// link to a private conversation.
export async function feedbackImageUrl(feedbackId, imageId, admin = false) {
  const path = admin
    ? `/admin/feedback/${feedbackId}/images/${imageId}`
    : `/feedback/${feedbackId}/images/${imageId}`;
  const token = admin ? adminAuthToken() : localStorage.getItem(USER_TOKEN_KEY);
  const res = await fetch(`${BASE}/api${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new Error("Could not load that picture");
  return URL.createObjectURL(await res.blob());
}

const USER_TOKEN_KEY = "nabs_user_token";

// Token for admin routes: the PIN admin token wins; a designated Discord admin
// has no admin token, so fall back to their user token (the backend accepts it
// for admin routes when the account is a live-designated admin). EVERY admin
// call must use this — a bare getToken() breaks for Discord admins.
function adminAuthToken() {
  return getToken() || localStorage.getItem(USER_TOKEN_KEY);
}

// The same rights, but WITH a face on them.
//
// adminAuthToken above prefers the PIN token, which carries no identity: it
// says "an admin" and nothing else. That is right for editing a result, and
// wrong for writing in a report thread, where the drivers are reading a
// message and want to know which steward wrote it. When the person at the
// keyboard is signed in with Discord AND is a designated admin, their own
// token opens the same doors and comes with their name.
//
// Falls back to the PIN token, so a PIN-only admin can still write; they just
// appear as the office, because that is all anybody knows about them.
function adminIdentityToken() {
  try {
    const user = JSON.parse(localStorage.getItem("nabs_user") || "null");
    const ut = localStorage.getItem(USER_TOKEN_KEY);
    if (user?.isAdmin && ut) return ut;
  } catch {
    /* fall through to the PIN token */
  }
  return adminAuthToken();
}

// Where Discord should send the user back after login — always the current host
// (localhost in dev, the tunnel URL when shared). Must be registered in the
// Discord app's OAuth2 redirects.
function discordRedirectUri() {
  return `${window.location.origin}/auth/discord/callback`;
}

// OAuth `state`: the thing that ties the login Discord sends back to the login
// this browser actually started. Without it, anyone can hand a victim a link
// that finishes an authorization the ATTACKER began, and the victim's browser
// silently ends up holding a session for the attacker's Discord account — every
// RSVP and profile edit after that lands on the wrong person. The Steam link
// already does this (backend/src/routes/steamAuth.js); Discord never did.
//
// Kept in sessionStorage rather than signed by the server on purpose: the check
// that matters is "did THIS browser start this flow", and a server-signed token
// answers a different question, since an attacker can ask the server for one
// just as easily. sessionStorage is per-tab and same-origin, which is exactly
// the boundary an attacker cannot reach across. Discord returns the value
// verbatim, so the callback page can compare and refuse.
const DISCORD_STATE_KEY = "nabs_discord_state";
export function newDiscordLoginState() {
  const nonce =
    (window.crypto?.randomUUID?.() || String(Math.random()).slice(2) + Date.now().toString(36)).replace(/-/g, "");
  try {
    sessionStorage.setItem(DISCORD_STATE_KEY, nonce);
  } catch {
    /* private mode with no storage — the backend still gets a state, the
       callback just cannot verify it and will say so rather than guess */
  }
  return nonce;
}
export function takeDiscordLoginState() {
  try {
    const v = sessionStorage.getItem(DISCORD_STATE_KEY);
    sessionStorage.removeItem(DISCORD_STATE_KEY);
    return v;
  } catch {
    return null;
  }
}

// Where to land after a Discord login, when it was started somewhere with an
// obvious "and then?" — the attendance page's sign-in banner sets it, so a
// member who came to answer for Friday's race comes back to that question
// rather than to their profile. Everything else leaves it unset and keeps the
// old destination.
//
// Only an in-site path is ever stored: anything starting "//" or carrying a
// scheme is refused, so this can never become a redirect off the site.
const DISCORD_RETURN_KEY = "nabs_discord_return";
export function setDiscordReturnTo(path) {
  const p = String(path || "");
  if (!p.startsWith("/") || p.startsWith("//")) return;
  try {
    sessionStorage.setItem(DISCORD_RETURN_KEY, p);
  } catch {
    /* private mode with no storage — the login still works, it just lands on
       the profile like it always did */
  }
}
export function takeDiscordReturnTo() {
  try {
    const v = sessionStorage.getItem(DISCORD_RETURN_KEY);
    sessionStorage.removeItem(DISCORD_RETURN_KEY);
    return v && v.startsWith("/") && !v.startsWith("//") ? v : null;
  } catch {
    return null;
  }
}

// Who invited this visitor, as they typed it on the sign-in page: a member's
// name or invite code. Handed to the backend with the Discord login, which is
// the moment the league knows who the newcomer is. Kept in this tab only
// (sessionStorage), and cleared once the login has gone through, so the next
// person to sign in on the same machine does not inherit it. A click on an
// invite link no longer credits anybody: the newcomer has to say it.
const INVITED_BY_KEY = "nabs_invited_by";
export function rememberInviter(text) {
  const t = String(text || "").trim().slice(0, 64);
  try {
    if (t) sessionStorage.setItem(INVITED_BY_KEY, t);
    else sessionStorage.removeItem(INVITED_BY_KEY);
  } catch {
    /* no storage: the member can still name them on the points page */
  }
}
export function storedInviter() {
  try {
    return sessionStorage.getItem(INVITED_BY_KEY) || null;
  } catch {
    return null;
  }
}
export function forgetInviter() {
  rememberInviter("");
}

// The series the site is currently viewing (a URL slug), or null for the
// active (primary) series. Set by the SeriesProvider; appended to every
// season-scoped read so all data is transitively series-scoped. Mirrors
// setSelectedSeason below, one level higher.
let SELECTED_SERIES = null;
export function setSelectedSeries(slug) {
  SELECTED_SERIES = slug || null;
}
export function getSelectedSeries() {
  return SELECTED_SERIES;
}
function seriesQ() {
  return SELECTED_SERIES ? `?series=${encodeURIComponent(SELECTED_SERIES)}` : "";
}

// Glue a seriesQ() (which is "?series=..." or nothing at all) together with
// further params. Appending "&track=..." to an empty seriesQ built a URL whose
// query never started, and the backend saw no track at all.
function andQ(...parts) {
  const bare = parts.map((p) => String(p || "").replace(/^[?&]/, "")).filter(Boolean);
  return bare.length ? `?${bare.join("&")}` : "";
}

// The season the public site is currently viewing (a round number), or null for
// the active season. Set by the SeasonProvider; appended to season-scoped reads.
let SELECTED_SEASON = null;
export function setSelectedSeason(n) {
  SELECTED_SEASON = n === undefined ? null : n;
}
export function getSelectedSeason() {
  return SELECTED_SEASON;
}
function seasonQ(extra = "") {
  const parts = [];
  if (SELECTED_SEASON != null) parts.push(`season=${SELECTED_SEASON}`);
  if (SELECTED_SERIES) parts.push(`series=${encodeURIComponent(SELECTED_SERIES)}`);
  if (extra) parts.push(extra);
  return parts.length ? `?${parts.join("&")}` : "";
}
// Query string for a read that may target an EXPLICIT season (e.g. the Welcome
// page always shows the active season regardless of the switcher). `null`/
// undefined falls back to the currently-selected season. The series always
// rides along — an explicit season number means "this season OF THIS SERIES".
function seasonParam(n) {
  if (n == null) return seasonQ();
  const parts = [`season=${n}`];
  if (SELECTED_SERIES) parts.push(`series=${encodeURIComponent(SELECTED_SERIES)}`);
  return `?${parts.join("&")}`;
}
// "&upTo=7" or "?upTo=7", depending on whether seasonParam already opened the
// query string. The standings posters freeze a table after a round, and every
// one of those reads has to get the number the same way.
function upToQ(season, upTo) {
  if (!upTo) return "";
  return `${seasonParam(season) ? "&" : "?"}upTo=${upTo}`;
}

// For POST bodies that target the admin's currently-edited season: the series
// rides along so the backend's active-season fallback stays inside the series.
// POSTs one file to an admin endpoint as multipart "file". XHR rather than
// fetch so the UI can show real upload progress: onProgress(percent 0-100).
function adminUploadWithProgress(path, file, onProgress) {
  return new Promise((resolve, reject) => {
    const fd = new FormData();
    fd.append("file", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${BASE}/api${path}`);
    const token = adminAuthToken();
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let data = null;
      try { data = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch { /* non-JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data);
      const err = new Error((data && data.error) || `Upload failed (${xhr.status})`);
      err.status = xhr.status;
      reject(err);
    };
    xhr.onerror = () => reject(new Error("Upload failed (network error)"));
    xhr.send(fd);
  });
}

function seriesBody() {
  return SELECTED_SERIES ? { series: SELECTED_SERIES } : {};
}

// The recorded-laps reads: `series` is the league whose laps are wanted, when
// the comparison card has been switched to one that is not the series the page
// is viewing. Without one (or with the viewed series itself) the season
// switcher applies as usual; with another league the switcher's number would
// name a season of the WRONG league, so the read goes without it and the
// backend answers for that league's running season.
function telemetryQ(series) {
  if (series && series !== SELECTED_SERIES) return `?series=${encodeURIComponent(series)}`;
  return seasonQ();
}

// Drop a dead Discord session (expired 30-day token, or a token the backend
// rejected outright). Clearing the stored profile flips the whole UI to
// logged-out via the "nabs-auth" event — without this, the nav keeps showing
// the member as signed in while every action fails. NOT triggered by 401s a
// valid-but-unlinked session can hit ("Sign in with Discord…"), only when the
// token itself is done.
function dropDeadUserSession(data) {
  const ut = localStorage.getItem(USER_TOKEN_KEY);
  if (!ut) return;
  const invalidByServer = data && data.error === "Invalid or expired session";
  if (!invalidByServer && !userTokenExpired(ut)) return;
  localStorage.removeItem(USER_TOKEN_KEY);
  localStorage.removeItem("nabs_user");
  if (typeof window !== "undefined") window.dispatchEvent(new Event("nabs-auth"));
}

// The JWT's expiry rides in its (unsigned, world-readable) payload.
function userTokenExpired(token) {
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof payload.exp === "number" && payload.exp * 1000 < Date.now();
  } catch {
    return false;
  }
}

// Plain-language stand-in when the server sends no message of its own. The old
// text was the bare "Request failed (500)", which meant nothing to a driver
// looking at the standings.
function humanHttpError(status) {
  if (status === 404) return "We couldn't find that.";
  if (status === 403) return "You don't have access to that.";
  if (status === 413) return "That file is too big.";
  if (status === 429) return "Too many requests just now. Give it a moment and try again.";
  if (status >= 500) return "The league server is having a moment. Try again shortly.";
  return "That didn't work. Try again.";
}

// The last answer to every GET this tab has made, so a page opened a second
// time can show what it had at once while the fresh read is on its way (see
// useApi). Keyed on the path AND the credentials it went out with: an admin's
// answer (private seasons included) is never served to the visitor the same
// browser turns into after signing out. Any write empties it, so nothing that
// was just changed is shown from memory. Memory only, gone on reload.
const GET_CACHE = new Map();
const GET_CACHE_MAX = 80;
// Answers too big to keep around on a phone (telemetry laps, big exports):
// they still load normally, they just are not remembered.
const GET_CACHE_MAX_CHARS = 400_000;
const TOO_BIG = new WeakSet();
let PEEKING = false;

// The primary series' slug (set by the SeriesProvider). A read with no
// ?series= is answered for the primary series, so "/races" from the root page
// and "/races?series=<primary>" from /s/<primary>/races are the same answer —
// one cache entry, or the first tab switch off Home always missed.
let PRIMARY_SERIES = null;
export function setPrimarySeries(slug) {
  PRIMARY_SERIES = slug || null;
}
function cacheKey(path, auth) {
  const [base, query = ""] = path.split("?");
  const params = new URLSearchParams(query);
  if (PRIMARY_SERIES && params.get("series") === PRIMARY_SERIES) params.delete("series");
  params.sort();
  const q = params.toString();
  return `${base}${q ? `?${q}` : ""}|${auth || ""}`;
}

// Runs a read function in "peek" mode: no request leaves, and the answer is the
// remembered one if the read is a plain api call this tab has made before.
// Anything else (a read that chains .then, combines several, or was never
// made) peeks as null.
export function peekCached(fn) {
  PEEKING = true;
  try {
    const p = fn();
    return p && Object.prototype.hasOwnProperty.call(p, "cached") ? { data: p.cached } : null;
  } catch {
    return null;
  } finally {
    PEEKING = false;
  }
}

function request(path, opts = {}) {
  const { method = "GET", auth = false, userAuth = false, identityAuth = false, form = false } = opts;
  const headers = {};
  if (!form) headers["Content-Type"] = "application/json";
  if (auth || identityAuth) {
    const token = identityAuth ? adminIdentityToken() : adminAuthToken();
    if (token) headers["Authorization"] = `Bearer ${token}`;
  }
  if (userAuth) {
    const ut = localStorage.getItem(USER_TOKEN_KEY);
    if (ut) headers["Authorization"] = `Bearer ${ut}`;
  }
  // `fresh`: something that changes by the second is not worth remembering.
  const key = method === "GET" && !opts.fresh ? cacheKey(path, headers.Authorization) : null;
  if (PEEKING) {
    // A promise that never settles: whatever the read function chains onto it
    // simply never runs, and only a bare call keeps the `cached` field.
    const idle = new Promise(() => {});
    idle.peek = true;
    if (key && GET_CACHE.has(key)) idle.cached = GET_CACHE.get(key);
    return idle;
  }
  return send(path, opts, headers).then((data) => {
    if (key) {
      GET_CACHE.delete(key);
      if (data && typeof data === "object" && TOO_BIG.has(data)) return data;
      GET_CACHE.set(key, data);
      if (GET_CACHE.size > GET_CACHE_MAX) GET_CACHE.delete(GET_CACHE.keys().next().value);
    } else if (method !== "GET") {
      GET_CACHE.clear();
    }
    return data;
  });
}

async function send(path, { method = "GET", body, auth = false, userAuth = false, form = false, signal } = {}, headers) {
  let res;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      method,
      headers,
      signal,
      body: form ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch {
    // fetch itself rejects when the connection never happens (offline, DNS,
    // server down). Its own wording is "Failed to fetch", which was shown to
    // the visitor verbatim.
    const offline = new Error("No connection to the league server. Check your internet and try again.");
    offline.status = 0;
    throw offline;
  }
  const text = await res.text();
  // A proxy or gateway that answers with an HTML error page would otherwise
  // blow up here, and the raw parser message ("Unexpected token '<' …") ended
  // up on screen as if it were our error text.
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (text.length > GET_CACHE_MAX_CHARS && data && typeof data === "object") TOO_BIG.add(data);
  if (!res.ok) {
    // An expired/invalid admin token: drop it and let the admin UI bounce back
    // to the login screen instead of pretending we're still signed in. Discord
    // admins have no PIN token — their admin calls ride on the user token, so
    // a dead one is cleared the same way as on member routes below.
    if (res.status === 401 && auth) {
      if (getToken()) setToken(null);
      else dropDeadUserSession(data);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("nabs-admin-unauthorized"));
      }
    }
    // A member call rejected because the Discord session itself is dead
    // (30-day token ran out, or the backend no longer accepts it): log the
    // UI out instead of showing a signed-in nav over failing features.
    if (res.status === 401 && userAuth) {
      dropDeadUserSession(data);
    }
    const err = new Error((data && data.error) || humanHttpError(res.status));
    err.status = res.status;
    err.data = data; // e.g. { needsConfirm: true } on overwrite guards
    throw err;
  }
  return data;
}

// Read a picked file ourselves before it is posted.
//
// A phone hands the browser a HANDLE, not the bytes: the picture may still be
// in the cloud, on a card that has gone back to sleep, or behind a gallery app
// that answers slowly. Attach that handle to a form and the browser streams
// whatever it can get while the request is already open — and a short read
// becomes a short body, which the server cannot tell from a small picture. That
// is how a logo ends up on the poster with its bottom half missing.
//
// Reading it here first turns that into an error before anything is sent, and
// what then goes up is the bytes we are actually holding.
async function wholeFile(file) {
  if (!file || typeof file.arrayBuffer !== "function") return file;
  let bytes;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    throw new Error("That file could not be read off this device. If it lives in a cloud album, save it to the phone first and try again.");
  }
  if (file.size && bytes.byteLength < file.size) {
    throw new Error(
      `Only ${bytes.byteLength.toLocaleString("en-GB")} of this file's ${file.size.toLocaleString("en-GB")} bytes could be read — it may still be syncing. Try again, or save it to this device first.`
    );
  }
  return new File([bytes], file.name || "upload", { type: file.type || "application/octet-stream" });
}

function constructorStandings(tier, season, upTo, drops) {
  const base = `/standings/constructors/${tier}${seasonParam(season)}${upToQ(season, upTo)}`;
  const dropsQ = drops == null ? "" : `${base.includes("?") ? "&" : "?"}drops=${drops}`;
  return request(`${base}${dropsQ}`, { auth: true });
}

export const api = {
  // public (season-scoped reads honour the selected season)
  // Season-scoped reads default to the selected season; pass an explicit season
  // number to target a specific one (the Welcome page pins the active season).
  // auth:true attaches the admin token when present (harmless for the public:
  // these routes never require it), so a signed-in admin can preview a PRIVATE
  // season on the real site. Without the token the backend hides that data.
  // `upTo` is a round number: the table as it stood AFTER that round, for the
  // standings posters. Omitted = the season as it stands now.
  // `drops` asks for the late-season preview: each driver's N worst results so
  // far dropped, as if the rounds still to come were all better.
  // `division` 2 = the Division 2 table (a season's second field).
  driverStandings: (season, upTo = null, drops = null, division = 1) => {
    const base = `/standings/drivers${seasonParam(season)}${upToQ(season, upTo)}`;
    const dropsQ = drops == null ? "" : `${base.includes("?") ? "&" : "?"}drops=${drops}`;
    const divQ = division === 2 ? `${base.includes("?") || dropsQ ? "&" : "?"}division=2` : "";
    return request(`${base}${dropsQ}${divQ}`, { auth: true });
  },
  // End-of-season honours (champion, awards) for the finished-season home hero.
  seasonHonours: (season) => request(`/standings/honours${seasonParam(season)}`, { auth: true }),
  // Every rated driver of the season incl. card look — the standings "Cards" view.
  seasonRatings: (season) => request(`/standings/ratings${seasonParam(season)}`, { auth: true }),
  // All-time records of the viewed series (Hall of Fame page). Series-scoped.
  seriesRecords: () => request(`/standings/records${seriesQ()}`, { auth: true }),
  // The awards the league handed out, every season of the viewed series (Hall of Fame).
  seriesAwards: () => request(`/standings/awards${seriesQ()}`, { auth: true }),
  // Races of an EXPLICIT season (e.g. the next-season teaser), regardless of
  // the season the site is currently viewing (within the current series).
  racesFor: (n) => request(`/races${seasonParam(n)}`, { auth: true }),
  // One person's whole record, every league in it (the /career page). `key` is
  // the person's handle or any of their row ids — never series-scoped, which is
  // the point of the page.
  career: (key) => request(`/career/${key}`, { auth: true }),
  driverProfile: (id) => request(`/drivers/${id}/profile`, { auth: true }),
  driverRating: (id) => request(`/drivers/${id}/rating`, { auth: true }),
  // One driver row's season told in chapters (backend services/seasonReviewService.js).
  driverSeasonReview: (id) => request(`/drivers/${encodeURIComponent(id)}/season-review`, { auth: true }),
  // How far a member got through their own Wrapped (admin System > Wrapped).
  wrappedSeen: (id, slide, slides) => request(`/drivers/${encodeURIComponent(id)}/season-review/seen`, { method: "POST", body: { slide, slides }, auth: true }),
  adminSeasonReview: () => request("/admin/season-review", { auth: true }),
  setSeasonReviewMode: (mode) => request("/admin/season-review", { method: "PUT", body: { mode }, auth: true }),
  setSeasonReviewUntil: (until) => request("/admin/season-review", { method: "PUT", body: { until }, auth: true }),
  setSeasonReviewSeasons: (seasonIds) => request("/admin/season-review", { method: "PUT", body: { seasonIds }, auth: true }),
  // The public profile page: `id` may be the person's handle (name in url
  // form) instead of a row id. The backend resolves it within the viewed
  // series and the season given (null = the selected one) to the right row.
  driverProfileAt: (id, season) => request(`/drivers/${id}/profile${seasonParam(season)}`, { auth: true }),
  driverRatingAt: (id, season) => request(`/drivers/${id}/rating${seasonParam(season)}`, { auth: true }),
  // End-of-season ratings, one point per finished season (public profile chart).
  driverRatingSeasons: (id) => request(`/drivers/${id}/rating/seasons`, { auth: true }),
  // Which kind of circuit the person behind a driver row goes best on:
  // "all" = every season of this league, "season" = the row's own
  // (backend services/trackStrengthService.js).
  driverTrackStrengths: (id, scope = "all") =>
    request(`/drivers/${id}/track-strengths?scope=${scope === "season" ? "season" : "all"}`, { auth: true }),
  // Own round-by-round rating history + component breakdown (My Rating tab).
  // `driverId` is one of the person's OWN league rows (api.myLeagues): a rating
  // belongs to a league — it ranks you against that field, over that series'
  // seasons — so the page names the row it means instead of letting the backend
  // fall back to whichever row the Discord link sits on. Left out, that
  // fallback still applies, which is right for a member racing in one league.
  // Not seriesQ(): the id is the person's row IN that series, and the backend
  // checks it is theirs.
  myRatingHistory: (driverId = null) =>
    request(`/me/rating/history${driverId ? `?driverId=${encodeURIComponent(driverId)}` : ""}`, { userAuth: true }),
  // Per-race career curve — heavier, so it loads only on demand. Same row as
  // the history above, or the curve would be another league's.
  myRatingCareer: (driverId = null) =>
    request(`/me/rating/career${driverId ? `?driverId=${encodeURIComponent(driverId)}` : ""}`, { userAuth: true }),
  // `upTo` freezes the table after that round, for the constructors poster.
  // `drops` is the same late-season preview as on the driver table: driver
  // results dropped (never whole team rounds), see constructorStandings below.
  t1Standings: (season, upTo = null, drops = null) => constructorStandings("t1", season, upTo, drops),
  t2Standings: (season, upTo = null, drops = null) => constructorStandings("t2", season, upTo, drops),
  // Division 2's own teams.
  div2Standings: (season, upTo = null, drops = null) => constructorStandings("div2", season, upTo, drops),
  races: (season, { includeSprints } = {}) =>
    request(
      // includeSprints: also list the hidden sprint-classification rows of
      // sprint weekends (results editor only — calendars never want them).
      `/races${seasonParam(season)}${includeSprints ? `${seasonParam(season) ? "&" : "?"}includeSprints=1` : ""}`,
      { auth: true }
    ),
  raceResults: (id) => request(`/races/${id}/results`, { auth: true }),
  // Version of a page's link-preview picture (backend lib/sharePictures.js),
  // for the address bar (hooks/useShareVersion.js). Only the address's own
  // parameters go along, not the season the switcher has selected: the
  // version must name the picture Discord gets for exactly this address.
  // { version: "3fa2c" } or { version: null } when the page has none.
  shareVersion: (path, { race, season } = {}) =>
    request(
      `/share/version?${new URLSearchParams({
        path,
        ...(race ? { race } : {}),
        ...(season ? { season } : {}),
      })}`
    ),
  // The round's running order lap by lap, whole field — the "Lap by lap" view
  // of a classification. Only asked for when that view is opened: it is a
  // point per car per lap.
  raceLaps: (id) => request(`/races/${id}/laps`, { auth: true }),
  // Admin-stored track flag countries ({ trackKey: "gb", ... }), loaded once at
  // app boot and layered over the static circuit table (circuits.js flagFor).
  trackCountries: () => request(`/tracks/countries`),
  trackOutlines: () => request(`/tracks/outlines`),
  // A circuit's types and named corners, for any spelling of it (a calendar
  // name or an AC folder id off a telemetry lap). Backend lib/trackProfile.js.
  // The layout (AC's own id) decides whether default corner names apply.
  trackProfile: (track, layout = "") =>
    request(`/tracks/profile?track=${encodeURIComponent(track)}${layout ? `&layout=${encodeURIComponent(layout)}` : ""}`),
  // Track history across the series' seasons (userAuth so a member gets their own record).
  trackHistory: (track) =>
    request(
      `/tracks/history?track=${encodeURIComponent(track)}${SELECTED_SERIES ? `&series=${encodeURIComponent(SELECTED_SERIES)}` : ""}`,
      { userAuth: true }
    ),
  teams: () => request(`/teams${seasonQ()}`, { auth: true }),
  // The season's transfer market: every driver's team round by round, and
  // the moves (backend services/teamHistoryService.js). Not `teamHistory`:
  // that is one team's seasons, for the team page.
  transferMarket: () => request(`/teams/history${seasonQ()}`, { auth: true }),
  seasons: () => request(`/seasons${seriesQ()}`, { auth: true }),
  // All visible racing series, switcher order (admins also get private ones).
  series: () => request("/series", { auth: true }),
  // A special event's promo page: the series, its race and its pictures.
  seriesPromo: (slug) => request(`/series/${encodeURIComponent(slug)}/promo`, { auth: true }),
  // Global search across drivers/teams/races/seasons/series — NOT scoped to the
  // current series/season (built without seriesQ/seasonQ on purpose). auth:true
  // so a signed-in admin also gets private-season/series hits.
  search: (q) => request(`/search?q=${encodeURIComponent(q)}`, { auth: true }),
  // Admin "All time" search: every matching row across ALL seasons of the
  // currently edited series (one row per season), for jumping into edits.
  adminSearch: (q) =>
    request(
      `/search/admin?q=${encodeURIComponent(q)}${SELECTED_SERIES ? `&series=${encodeURIComponent(SELECTED_SERIES)}` : ""}`,
      { auth: true }
    ),
  // The next ANNOUNCED upcoming season for the "Coming up" strip (or null).
  seasonTeaser: () => request(`/seasons/teaser${seriesQ()}`),
  leagueStats: () => request("/settings/league-stats"),
  // Every season this team has raced and where it finished, for the team page's
  // career table and its constructor seals.
  teamHistory: (id) => request(`/teams/${id}/history`, { auth: true }),
  // Everyone who ever raced for the team, with the points, wins, podiums and
  // starts they scored for it across every season (team page, all-time drivers).
  teamDrivers: (id) => request(`/teams/${id}/drivers`, { auth: true }),
  // Tiny "is anything happening" poll for the nav bar's live dot. Deliberately
  // not the timing board, which is the whole grid.
  liveStatus: () => request(`/live/status${seriesQ()}`),
  // Every race server with its own "is anything happening" answer, so the Live
  // page's switch can say which board is worth looking at. `server` is only
  // used to keep the reply about the same series; the list is always all of them.
  liveServers: () => request(`/live/servers${seriesQ()}`),
  // The main colour of every car on a board, by "<car>/<skin>". Special events
  // only: they have no team colours to go by.
  liveLiveries: (server) => request(`/live/liveries?server=${encodeURIComponent(server)}`),
  // For an <img>, so it needs the whole address.
  liveLiveryImage: (server, car, skin) =>
    withApiBase(
      `/api/live/livery.jpg?server=${encodeURIComponent(server)}&car=${encodeURIComponent(car)}&skin=${encodeURIComponent(skin)}`
    ),
  // The files the race server checksums, with ITS hashes — the /content-check
  // page compares them against the driver's own copies in the browser.
  contentCheck: (server = null) =>
    request(`/content-check${server ? `?server=${encodeURIComponent(server)}` : ""}`),
  // A two-hour code an admin pastes into the Windows tool instead of the admin
  // PIN, to save their install as the reference (admins only).
  contentReferenceCode: () => request("/content-check/reference-code", { auth: true }),
  // Live championship projection (only { active: true } while a league race is
  // running). auth:true so an admin's ?simulate demo request is recognised.
  // `server` is the Live page's switch: the projection has to be about the board
  // on screen, not the one the series is assigned to.
  liveChampionship: (simulate = false, server = null) => {
    const parts = [];
    if (SELECTED_SERIES) parts.push(`series=${encodeURIComponent(SELECTED_SERIES)}`);
    if (server) parts.push(`server=${encodeURIComponent(server)}`);
    if (simulate) parts.push("simulate=1");
    return request(`/live/championship${parts.length ? `?${parts.join("&")}` : ""}`, { auth: true });
  },
  // The circuit on air as a line from the start line round, in world metres,
  // for the live map's sector colours. `ver` is the board's map version, so a
  // track change asks again instead of reading the cached answer.
  liveTrackLine: (server = null, ver = 0, road = false) => {
    const parts = [`v=${encodeURIComponent(ver)}`];
    if (road) parts.push("road=1");
    if (SELECTED_SERIES) parts.push(`series=${encodeURIComponent(SELECTED_SERIES)}`);
    if (server) parts.push(`server=${encodeURIComponent(server)}`);
    return request(`/live/track-line?${parts.join("&")}`);
  },
  // Which cars on the live board are the signed-in member's own (the board's
  // pseudonymous ids), for the map's pit window. Empty when signed out.
  // `division`: the field the member races in this season (2 = Division 2).
  liveMe: () => request(`/live/me${seriesQ()}`, { userAuth: true }),
  // Race control (stewards + admins): does this viewer get the button, the
  // incidents of the session on air, and the two things a steward changes.
  raceControlAccess: () => request("/live/incidents/access", { auth: true }),
  raceControlIncidents: (server = null, demo = null, after = null) => {
    const parts = [];
    if (SELECTED_SERIES) parts.push(`series=${encodeURIComponent(SELECTED_SERIES)}`);
    if (server) parts.push(`server=${encodeURIComponent(server)}`);
    if (demo) parts.push(`demo=${encodeURIComponent(demo)}`);
    if (after) parts.push(`after=${encodeURIComponent(after)}`);
    return request(`/live/incidents${parts.length ? `?${parts.join("&")}` : ""}`, { auth: true });
  },
  // The pairing code for the game app, and whether the app is on the line.
  raceControlMe: () => request("/race-control/me", { userAuth: true }),
  newRaceControlCode: () => request("/race-control/code", { method: "POST", userAuth: true }),
  setRaceControlMinKmh: (minKmh) =>
    request("/live/incidents/settings", { method: "PUT", body: { minKmh }, auth: true }),

  // events / RSVP (public; scoped to the viewed season, default active)
  // Attendance is about UPCOMING races, so these deliberately ignore the
  // season switcher (series only): next season's sign-ups must show while the
  // current season is still the one being viewed.
  // Races the attendance page asks about. Hidden ones are gone for everybody,
  // admin included — only the admin's own Attendance tab passes includeHidden,
  // which is the one place they can be brought back.
  events: (includeHidden = false) => {
    const q = seriesQ();
    const extra = includeHidden ? `${q ? "&" : "?"}includeHidden=1` : "";
    return request(`/events${q}${extra}`, { auth: true });
  },
  attendanceOpen: () => request(`/events/open${seriesQ()}`, { auth: true }),
  // `car` = a special event's { carNumber, liveryUrl }, sent with the sign-up.
  // A newcomer's first answer also makes their driver; the reply then carries
  // `joined: { driverId, driverName }` (hooks/useAuth.js adoptDriver).
  rsvp: (raceId, driverId, status, car = null) =>
    request(`/events/${raceId}/rsvp`, { method: "POST", body: { driverId, status, ...(car || {}) }, userAuth: true }),
  // A special event's car for the signed-in member: read it, change it after
  // signing up. And all of them with the livery links, admins only.
  myCar: (raceId) => request(`/events/${raceId}/my-car`, { userAuth: true }),
  updateMyCar: (raceId, car) => request(`/events/${raceId}/my-car`, { method: "PUT", body: car, userAuth: true }),
  raceCars: (raceId) => request(`/events/${raceId}/cars`, { identityAuth: true }),
  // Admins only: a driver's car, also after the liveries closed.
  updateRaceCar: (raceId, driverId, car) =>
    request(`/events/${raceId}/cars/${driverId}`, { method: "PUT", body: car, identityAuth: true }),
  removeRsvp: (raceId, driverId) =>
    request(`/events/${raceId}/rsvp/${driverId}`, { method: "DELETE", userAuth: true }),
  // Steam ids for one race's entry list, admins only. Its own request rather
  // than a field on /events: a Steam id names a real account and the entry list
  // is a page the whole league reads.
  raceSteamIds: (raceId) => request(`/events/${raceId}/steam-ids`, { identityAuth: true }),
  // Admin override, from Admin -> Attendance -> "Grid & waiting list": set
  // somebody's answer, or pass null to take it away. The capacity does not
  // apply here and nothing moves up the waiting list by itself, so an admin
  // can empty a seat and then give it to the person they meant.
  adminSetAnswer: (raceId, driverId, status) =>
    request(`/admin/attendance/${raceId}/answer`, {
      method: "POST",
      body: { driverId, status: status || null },
      identityAuth: true,
    }),
  // One click for the pair of moves: the accepted driver to the queue, the
  // waiting one into their seat. Net zero against the grid size, which the
  // two-step version is not while it sits between the clicks.
  adminSwapAnswers: (raceId, outDriverId, inDriverId) =>
    request(`/admin/attendance/${raceId}/swap`, {
      method: "POST",
      body: { outDriverId, inDriverId },
      identityAuth: true,
    }),
  // A grid that is over its number, back onto it: the last answers in move to
  // the waiting list, keeping their own sign-up time and so their place in the
  // queue. Nobody is promoted behind them.
  // `division` 2 trims Division 2's grid (a season's second field).
  adminTrimGrid: (raceId, division = 1) =>
    request(`/admin/attendance/${raceId}/trim`, { method: "POST", body: { division }, identityAuth: true }),
  // A logged-in account with no driver profile: { canJoin } says it signs
  // itself up with its first answer (or joinLeague below); { turnedAway } says
  // the admins said no once, and "I want to race" (requestRace) is what is
  // left, which the admin sees in Members → Needs attention.
  myRaceRequest: () => request("/me/race-request", { userAuth: true }),
  requestRace: (raceId) => request("/me/race-request", { method: "POST", body: { raceId }, userAuth: true }),
  // The profile's Join button: a reserve driver straight away, in the active
  // season of the series being viewed. -> { driverId, driverName }
  joinLeague: () => request("/me/join", { method: "POST", body: { series: SELECTED_SERIES || undefined }, userAuth: true }),

  // "Sign in through Steam": start returns the URL to send the browser to;
  // Steam then comes back to /auth/steam/callback in this app, and THAT page
  // hands the answer to verify with the member's own session attached. The
  // detour through our own page is deliberate (see backend/routes/steamAuth.js):
  // it is what proves the browser finishing the flow is the signed-in member.
  steamLinkStart: () =>
    request("/auth/steam/start", {
      method: "POST",
      body: { returnTo: `${window.location.origin}/auth/steam/callback` },
      userAuth: true,
    }),
  steamLinkVerify: (query) =>
    request("/auth/steam/verify", { method: "POST", body: { query }, userAuth: true }),
  steamUnlink: () => request("/auth/steam", { method: "DELETE", userAuth: true }),

  // notifications (the nav-bar bell; member-only)
  notifications: () => request("/notifications", { userAuth: true }),
  notificationsCount: () => request("/notifications/count", { userAuth: true }),
  markNotificationsSeen: () => request("/notifications/seen", { method: "POST", userAuth: true }),
  // The bell on this device (utils/phonePush.js).
  pushKey: () => request("/notifications/push", { userAuth: true }),
  pushSave: (subscription, topics) =>
    request("/notifications/push", { method: "POST", body: { subscription, topics }, userAuth: true }),
  pushRemove: (endpoint) => request("/notifications/push/remove", { method: "POST", body: { endpoint }, userAuth: true }),
  pushTest: (endpoint) => request("/notifications/push/test", { method: "POST", body: { endpoint }, userAuth: true }),
  adminPushStats: () => request("/admin/push-stats", { auth: true }),
  adminNotificationSettings: () => request("/admin/notification-settings", { auth: true }),
  saveNotificationSettings: (settings) =>
    request("/admin/notification-settings", { method: "PUT", body: { settings }, auth: true }),
  // The reminder goes to the drivers who have not answered, and only them. The
  // GET is the count the confirmation reads before anything is sent; the POST
  // answers with { sent, withoutLogin, lastSentAt }.
  adminAttendancePing: (raceId) =>
    request(`/admin/races/${raceId}/attendance-ping`, { method: "POST", auth: true }),
  adminAttendancePingPreview: (raceId) => request(`/admin/races/${raceId}/attendance-ping`, { auth: true }),
  // { [raceId]: { at, sent, withoutLogin } } — when each race was last reminded.
  adminAttendancePings: () => request("/admin/attendance-pings", { auth: true }),
  // Free announcements (Notifications tab). The series rides along because
  // "drivers of the season" means the running season of the series being
  // edited; the body's `id` is minted by the form and makes a resend harmless.
  adminAnnouncements: () => request(`/admin/announcements${seriesQ()}`, { auth: true }),
  sendAnnouncement: (body) =>
    request("/admin/announcements", { method: "POST", body: { ...body, ...seriesBody() }, auth: true }),

  // feedback (the floating Feedback button). Open to everyone — userAuth only
  // attaches the session when there is one, so a signed-in member's report
  // carries their name and a visitor's doesn't need an account at all.
  sendFeedback: (body) => request("/feedback", { method: "POST", body, userAuth: true }),
  adminFeedback: () => request("/admin/feedback", { auth: true }),
  // Team sign-up for a coming season (backend lib/teamSignups.js): the form on
  // the home page of the series an admin opened it for, and its admin list.
  teamSignup: () => request(`/team-signup${seriesQ()}`, { userAuth: true }),
  saveTeamSignup: (body) => request(`/team-signup${seriesQ()}`, { method: "PUT", body, userAuth: true }),
  withdrawTeamSignup: () => request(`/team-signup${seriesQ()}`, { method: "DELETE", userAuth: true }),
  adminTeamSignups: () => request("/admin/team-signups", { auth: true }),
  setTeamSignupSettings: (body) => request("/admin/team-signups/settings", { method: "PUT", body, auth: true }),
  updateTeamSignup: (id, body) => request(`/admin/team-signups/${encodeURIComponent(id)}`, { method: "PATCH", body, auth: true }),
  deleteTeamSignup: (id) => request(`/admin/team-signups/${encodeURIComponent(id)}`, { method: "DELETE", auth: true }),
  updateFeedback: (id, body) => request(`/admin/feedback/${id}`, { method: "PATCH", body, auth: true }),
  deleteFeedback: (id) => request(`/admin/feedback/${id}`, { method: "DELETE", auth: true }),
  // The conversation on a report: the admin answers (the sender's bell rings),
  // the sender writes back (the admins' bells ring). Member side needs a login,
  // so it rides on the user token.
  // Both directions take pictures too (up to four), so both are multipart.
  replyToFeedback: async (id, body, status, images = []) => {
    const fd = new FormData();
    fd.append("body", body || "");
    if (status !== undefined) fd.append("status", status);
    for (const f of images) fd.append("images", await wholeFile(f), f.name);
    return request(`/admin/feedback/${id}/reply`, { method: "POST", body: fd, auth: true, form: true });
  },
  myFeedback: () => request("/feedback/mine", { userAuth: true }),
  sendFeedbackReply: async (id, body, images = []) => {
    const fd = new FormData();
    fd.append("body", body || "");
    for (const f of images) fd.append("images", await wholeFile(f), f.name);
    return request(`/feedback/${id}/reply`, { method: "POST", body: fd, userAuth: true, form: true });
  },

  // logged-in driver self-service
  me: () => request("/me", { userAuth: true }),
  // The person's profile row in each league they race in (one per series):
  // the profile page offers to edit one league on its own from this.
  myLeagues: () => request("/me/leagues", { userAuth: true }),
  // Every self-service edit takes an optional driverId: one of the person's
  // own league rows to edit ALONE. Without it the edit is the person's and
  // lands on their row in every league.
  setMyCountry: (country, driverId) =>
    request("/me/country", { method: "PUT", body: { country, driverId }, userAuth: true }),
  updateMyProfile: (body, driverId) =>
    request("/me/profile", { method: "PUT", body: { ...body, driverId }, userAuth: true }),
  uploadMyPhoto: (file, driverId) => {
    const fd = new FormData();
    fd.append("file", file);
    if (driverId) fd.append("driverId", driverId);
    return request("/me/photo", { method: "POST", body: fd, userAuth: true, form: true });
  },
  clearMyPhoto: (driverId) =>
    request(`/me/photo${driverId ? `?driverId=${encodeURIComponent(driverId)}` : ""}`, {
      method: "DELETE",
      userAuth: true,
    }),
  // Deleting your own account (the /delete-account page). The preview counts
  // what would go; the delete itself is irreversible and says so everywhere it
  // is offered.
  deleteAccountPreview: () => request("/me/delete-account", { userAuth: true }),
  deleteAccount: () =>
    request("/me/delete-account", { method: "POST", body: { confirm: true }, userAuth: true }),
  // Which headline stat tiles the public profile shows (null = all six).
  setMyTiles: (tiles, driverId) =>
    request("/me/tiles", { method: "PUT", body: { tiles, driverId }, userAuth: true }),
  // How the picture sits on the rating card ({x,y,z,s} or null = default).
  // The picture and its framing are the person's: every one of their cards
  // gets them, in every series and season. driverId only says which row the
  // editor had open.
  setMyCardPhoto: (pos, driverId) =>
    request("/me/card-photo", { method: "PUT", body: { pos, driverId }, userAuth: true }),
  // A separate card-only picture (falls back to the profile photo when unset).
  uploadMyCardPhoto: (file, driverId) => {
    const fd = new FormData();
    fd.append("file", file);
    if (driverId) fd.append("driverId", driverId);
    return request("/me/card-photo-image", { method: "POST", body: fd, userAuth: true, form: true });
  },
  clearMyCardPhoto: (driverId) =>
    request(`/me/card-photo-image${driverId ? `?driverId=${encodeURIComponent(driverId)}` : ""}`, {
      method: "DELETE",
      userAuth: true,
    }),
  // Unlockable rating-card editions: the catalogue + unlock state for a row, the
  // person's season chips, and picking an edition (driverId = which season row).
  myCardEditions: (driverId) =>
    request(`/me/card-editions${driverId ? `?driverId=${encodeURIComponent(driverId)}` : ""}`, { userAuth: true }),
  myCardSeasons: () => request("/me/card-seasons", { userAuth: true }),
  setMyCardStyle: (driverId, style) =>
    request("/me/card-style", { method: "PUT", body: { driverId, style }, userAuth: true }),
  // Card animation switch: "off" = a still card, null = the edition's baseline motion.
  setMyCardAnim: (driverId, anim) =>
    request("/me/card-anim", { method: "PUT", body: { driverId, anim }, userAuth: true }),

  // the private Cockpit (member-only, always about the logged-in driver)
  cockpitOverview: () => request("/me/cockpit/overview", { userAuth: true }),
  cockpitSeason: () => request("/me/cockpit/season", { userAuth: true }),
  cockpitTracks: () => request("/me/cockpit/tracks", { userAuth: true }),
  cockpitCareer: () => request("/me/cockpit/career", { userAuth: true }),
  cockpitDuels: () => request("/me/cockpit/duels", { userAuth: true }),
  cockpitAchievements: () => request("/me/cockpit/achievements", { userAuth: true }),
  cockpitRaces: () => request("/me/cockpit/races", { userAuth: true }),
  cockpitInsights: () => request("/me/cockpit/insights", { userAuth: true }),
  cockpitRaceAnalysis: (raceId) => request(`/me/cockpit/race/${raceId}`, { userAuth: true }),
  saveCockpitGoals: (goals) => request("/me/cockpit/goals", { method: "PUT", body: { goals }, userAuth: true }),
  saveCockpitPins: (keys) => request("/me/cockpit/pins", { method: "PUT", body: { keys }, userAuth: true }),

  // driver market (identity from the Discord login). Season-scoped like
  // /events — without it, viewing another season shows that season's races
  // but the market of the ACTIVE one (the "Offer my seat" button vanished).
  market: () => request(`/market${seriesQ()}`, { userAuth: true }),
  offerSeat: (raceId) => request("/market/offer", { method: "POST", body: { raceId }, userAuth: true }),
  withdrawOffer: (offerId) => request(`/market/offer/${offerId}`, { method: "DELETE", userAuth: true }),
  expressInterest: (offerId) =>
    request(`/market/offer/${offerId}/interest`, { method: "POST", userAuth: true }),
  withdrawInterest: (offerId) =>
    request(`/market/offer/${offerId}/interest`, { method: "DELETE", userAuth: true }),
  pickReplacement: (offerId, driverId) =>
    request(`/market/offer/${offerId}/pick`, { method: "POST", body: { driverId }, userAuth: true }),
  // admin override of the market
  adminAssignSeat: (offerId, driverId) =>
    request(`/admin/market/${offerId}/assign`, { method: "POST", body: { driverId }, auth: true }),
  adminDeleteOffer: (offerId) => request(`/admin/market/${offerId}`, { method: "DELETE", auth: true }),
  // full takeover record of the selected season, completed races included
  adminMarketHistory: () => request(`/admin/market/history${seasonQ()}`, { auth: true }),
  // self-hosted traffic counter: fire-and-forget page-view beacon + admin stats.
  // sendBeacon survives tab closes and never blocks navigation; fetch keepalive
  // is the fallback. Both are best-effort — analytics must never throw.
  hit: (path) => {
    try {
      const url = `${BASE}/api/hit`;
      const body = JSON.stringify({ path });
      if (navigator.sendBeacon) {
        navigator.sendBeacon(url, new Blob([body], { type: "application/json" }));
      } else {
        fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
      }
    } catch {
      /* never let analytics break the page */
    }
  },
  adminTraffic: () => request("/admin/traffic", { auth: true }),
  adminTrafficDay: (day) => request(`/admin/traffic/${day}`, { auth: true }),
  remindWrapped: (seasonId, driverIds) =>
    request("/admin/wrapped-views/remind", { method: "POST", body: { seasonId, driverIds }, auth: true }),
  adminWrappedViews: (seasonId) => request(`/admin/wrapped-views${seasonId ? `?seasonId=${encodeURIComponent(seasonId)}` : ""}`, { auth: true }),

  // social links (public read + admin manage)
  socialLinks: () => request("/settings/social"),
  getSocial: () => request("/admin/social", { auth: true }),
  setSocial: (body) => request("/admin/social", { method: "PUT", body, auth: true }),

  // Social wall on the home page: the league's latest posts. YouTube arrives on
  // its own (channel feed), the rest is added by an admin.
  socialFeed: () => request("/settings/social-feed"),
  getSocialFeed: () => request("/admin/social-feed", { auth: true }),
  setSocialFeed: (config) => request("/admin/social-feed", { method: "PUT", body: { config }, auth: true }),
  addSocialPostsBulk: (text) => request("/admin/social-feed/posts/bulk", { method: "POST", body: { text }, auth: true }),
  updateSocialPost: (id, post) => request(`/admin/social-feed/posts/${id}`, { method: "PUT", body: { post }, auth: true }),
  deleteSocialPost: (id) => request(`/admin/social-feed/posts/${id}`, { method: "DELETE", auth: true }),
  refreshSocialPost: (id) => request(`/admin/social-feed/posts/${id}/refresh`, { method: "POST", auth: true }),
  uploadSocialCover: (id, file) => {
    const fd = new FormData();
    fd.append("file", file);
    return request(`/admin/social-feed/posts/${id}/cover`, { method: "POST", body: fd, auth: true, form: true });
  },
  clearSocialCover: (id) => request(`/admin/social-feed/posts/${id}/cover`, { method: "DELETE", auth: true }),

  // Live Timing page external links (public read + admin manage)
  // Per series: two leagues race on two servers, so the live-timing board, the
  // Content Manager join link and the stream belong to one of them, not to both.
  liveLinks: () => request(`/settings/live${seriesQ()}`),
  getLiveLinks: () => request(`/admin/live-links${seriesQ()}`, { auth: true }),
  setLiveLinks: (body) => request(`/admin/live-links${seriesQ()}`, { method: "PUT", body, auth: true }),
  // Which race server each series' live page follows.
  getLiveServers: () => request("/admin/live-servers", { auth: true }),
  // Whether this series' sign-up page draws its hotlap column.
  getAttendanceHotlaps: () => request(`/admin/attendance-hotlaps${seriesQ()}`, { auth: true }),
  setAttendanceHotlaps: (shown) =>
    request(`/admin/attendance-hotlaps${seriesQ()}`, { method: "PUT", body: { shown }, auth: true }),
  getImportServerPenalties: () => request(`/admin/import-server-penalties${seriesQ()}`, { auth: true }),
  setImportServerPenalties: (mode) =>
    request(`/admin/import-server-penalties${seriesQ()}`, { method: "PUT", body: { mode }, auth: true }),
  setLiveServers: (map) => request("/admin/live-servers", { method: "PUT", body: { map }, auth: true }),
  // Training best laps carried from session files onto the live board. The
  // track is optional: left out, it is whatever the series' race server is on
  // right now. seriesQ() answers "" when nothing is selected, so the track
  // cannot simply be appended with an ampersand — the two are assembled as one
  // query here.
  trainingBestLaps: (track = null) =>
    request(`/admin/live-best-laps${andQ(seriesQ(), track ? `track=${encodeURIComponent(track)}` : "")}`, { auth: true }),
  clearTrainingBestLaps: (track) =>
    request(`/admin/live-best-laps${andQ(seriesQ(), `track=${encodeURIComponent(track)}`)}`, { method: "DELETE", auth: true }),
  // One lap off the board: the row's driver handle and its time to the
  // millisecond, so what goes is the row that was pressed. It also blocks the
  // lap, which is what keeps the race server from putting it straight back
  // while it is still in the session that lap was set in.
  removeTrainingLap: (track, driver, ms) =>
    request(
      `/admin/live-best-laps/lap${andQ(
        seriesQ(),
        `track=${encodeURIComponent(track)}`,
        `driver=${encodeURIComponent(driver)}`,
        `ms=${encodeURIComponent(ms)}`
      )}`,
      { method: "DELETE", auth: true }
    ),
  // Undo one of those.
  restoreTrainingLap: (track, id) =>
    request(`/admin/live-best-laps/lap/restore${seriesQ()}`, { method: "POST", body: { track, id }, auth: true }),
  // The answer to "the server reset, keep the times?" — keep: true files them
  // like an uploaded session file would, keep: false drops them. clearCarried
  // also takes what is already carried for that circuit off the board, which
  // is only ever offered when the track itself changed.
  answerTrainingReset: (id, { keep, clearCarried = false } = {}) =>
    request(`/admin/live-best-laps/pending/${encodeURIComponent(id)}${seriesQ()}`, {
      method: "POST",
      body: { keep: !!keep, clearCarried: !!clearCarried },
      auth: true,
    }),
  // The car's data changed while the server sat on a track: that circuit's
  // telemetry laps and training times on the live board, picked by car and
  // optionally "recorded before", in the viewed series' running season. The
  // GET lists the season circuit by circuit and car by car, plus the track
  // the server is on now; `dryRun` only counts.
  lapWipePreview: () => request(`/admin/lap-wipe${seriesQ()}`, { auth: true }),
  wipeLapTimes: ({ circuit, cars, before = null, dryRun = false }) =>
    request(`/admin/lap-wipe${seriesQ()}`, {
      method: "POST",
      body: { circuit, cars, before, dryRun: !!dryRun },
      auth: true,
    }),
  // Session result files from the server manager, one or several at once.
  // Each lands on the track the FILE names, so the series is all that rides
  // along: it decides which race server's board they go to.
  uploadTrainingLaps: (series, files) => {
    const fd = new FormData();
    fd.append("series", series || "");
    for (const f of files) fd.append("files", f);
    return request("/admin/live-best-laps/files", { method: "POST", body: fd, auth: true, form: true });
  },

  // discord login. The redirect URI is derived from the current origin so login
  // works on localhost and over a tunnel without changing the backend .env.
  discordConfig: () =>
    request(
      `/auth/discord/config?redirect=${encodeURIComponent(discordRedirectUri())}` +
        `&state=${encodeURIComponent(newDiscordLoginState())}`
    ),
  // The viewed series rides along so the login's season handover lands the
  // member on THAT series' roster (fallback: the primary series).
  // Who invited them rides along too (see rememberInviter): this is the first
  // moment the league knows who the newcomer is.
  discordCallback: (code) =>
    request("/auth/discord/callback", {
      method: "POST",
      body: { code, redirectUri: discordRedirectUri(), invitedBy: storedInviter(), ...seriesBody() },
    }),

  // --- server tokens (trial feature; { enabled: false } while it is switched
  // off, which is what hides every door to it in the UI).
  tokens: () => request("/tokens", { userAuth: true }),
  tokenBalance: () => request("/tokens/balance", { userAuth: true }),
  // "I have shown them that number" — sent once the nav bar has played the rise.
  markTokensSeen: () => request("/tokens/seen", { method: "POST", userAuth: true }),
  // The race recap (backend lib/raceRecap.js): the round waiting to be shown
  // to this member, one round read again from its race page, and "seen".
  myRaceRecap: () => request("/me/race-recap", { userAuth: true }),
  // Only whether one is waiting ({ enabled, pending: { raceId, date } | null }):
  // what an open tab asks every half minute.
  myRaceRecapPeek: () => request("/me/race-recap?peek=1", { userAuth: true }),
  // Whether this member has a season Wrapped for that season (Home takeover).
  mySeasonWrapped: (seasonId) => request(`/me/season-wrapped?seasonId=${encodeURIComponent(seasonId)}`, { userAuth: true }),
  myRaceRecapFor: (raceId) => request(`/me/race-recap/${encodeURIComponent(raceId)}`, { userAuth: true }),
  markRaceRecapSeen: (raceId) => request("/me/race-recap/seen", { method: "POST", body: { raceId }, userAuth: true }),
  adminRaceRecap: () => request("/admin/race-recap", { auth: true }),
  setRaceRecapMode: (mode) => request("/admin/race-recap", { method: "PUT", body: { mode }, auth: true }),
  adminRaceRecapPreview: (raceId, driverId) =>
    request(
      `/admin/race-recap/preview?raceId=${encodeURIComponent(raceId)}${driverId ? `&driverId=${encodeURIComponent(driverId)}` : ""}`,
      { auth: true }
    ),
  // The news (backend routes/news.js). Reading is public; the desk takes an
  // admin OR a member an admin named a news writer, so it rides on whichever
  // token is there (the PIN, else the Discord session) and the server decides.
  // `lead` also asks for the article the desk put at the top of the home page.
  news: ({ category = "", q = "", before = "", limit = 0, lead = false } = {}) => {
    const qs = new URLSearchParams();
    if (category) qs.set("category", category);
    if (limit) qs.set("limit", String(limit));
    if (lead) qs.set("lead", "1");
    if (q) qs.set("q", q);
    if (before) qs.set("before", before);
    const s = qs.toString();
    return request(`/news${s ? `?${s}` : ""}`);
  },
  // The daily games (backend routes/games.js).
  gamesToday: () => request("/games/today", { userAuth: true }),
  gamesLeaderboard: () => request("/games/leaderboard", { userAuth: true }),
  lightsStart: (day) => request("/games/lights/start", { method: "POST", body: { day }, userAuth: true }),
  lightsFinish: (day, ms) => request("/games/lights/finish", { method: "POST", body: { day, ms }, userAuth: true }),
  drawHandIn: (day, points) => request("/games/draw/hand-in", { method: "POST", body: { day, points }, userAuth: true }),
  drawOthers: () => request("/games/draw/others", { userAuth: true }),
  billionNext: (day) => request("/games/billion/next", { method: "POST", body: { day }, userAuth: true }),
  billionAnswer: (day, id) => request("/games/billion/answer", { method: "POST", body: { day, id }, userAuth: true }),
  chessPuzzleMove: (day, move) => request("/games/chess/puzzle", { method: "POST", body: { day, move }, userAuth: true }),
  road: () => request("/games/road", { userAuth: true, fresh: true }),
  roadBegin: (driver) => request("/games/road/begin", { method: "POST", body: driver, userAuth: true }),
  roadParties: () => request("/games/road/parties", { userAuth: true, fresh: true }),
  roadParty: (code, v = null, signal) => request(`/games/road/party/${encodeURIComponent(code)}${v ? `?v=${v}` : ""}`, { userAuth: true, fresh: true, signal }),
  roadPartyOpen: (body) => request("/games/road/party", { method: "POST", body, userAuth: true }),
  roadPartyDo: (code, what, body) => request(`/games/road/party/${encodeURIComponent(code)}/${what}`, { method: "POST", body, userAuth: true }),
  roadChoose: (n, option, start) => request("/games/road/choose", { method: "POST", body: { n, option, start }, userAuth: true }),
  liveLobbies: () => request("/games/live", { userAuth: true, fresh: true }),
  liveRoom: (code, v, line, signal) => request(`/games/live/${encodeURIComponent(code)}${v ? `?v=${v}${line ? `&line=${line}` : ""}` : ""}`, { userAuth: true, fresh: true, signal }),
  liveOpen: (kind, open) => request("/games/live", { method: "POST", body: { kind, open }, userAuth: true }),
  liveDo: (code, what, body) => request(`/games/live/${encodeURIComponent(code)}/${what}`, { method: "POST", body, userAuth: true }),
  endless: (game) => request(`/games/endless/${game}`, { userAuth: true, fresh: true }),
  endlessNext: (game) => request(`/games/endless/${game}/next`, { method: "POST", userAuth: true }),
  endlessPlay: (game, move) => request(`/games/endless/${game}/play`, { method: "POST", body: move, userAuth: true }),
  duelLobby: () => request("/games/duel", { userAuth: true }),
  duel: (id) => request(`/games/duel/${encodeURIComponent(id)}`, { userAuth: true, fresh: true }),
  duelOffer: (to, pack) => request("/games/duel", { method: "POST", body: { to, pack }, userAuth: true }),
  duelDo: (id, what, body) => request(`/games/duel/${encodeURIComponent(id)}/${what}`, { method: "POST", body, userAuth: true }),
  chessLobby: () => request("/games/chess", { userAuth: true }),
  chessOpponents: () => request("/games/chess/opponents", { userAuth: true }),
  chessChallenge: (to, clock) => request("/games/chess/challenge", { method: "POST", body: { to, clock }, userAuth: true }),
  // With the version `v` the answer waits until there is a newer one.
  chessMatch: (id, v = null, signal) => request(`/games/chess/match/${encodeURIComponent(id)}${v ? `?v=${v}` : ""}`, { userAuth: true, fresh: true, signal }),
  chessAccept: (id) => request(`/games/chess/match/${id}/accept`, { method: "POST", userAuth: true }),
  chessDecline: (id) => request(`/games/chess/match/${id}/decline`, { method: "POST", userAuth: true }),
  chessMove: (id, move, n) => request(`/games/chess/match/${id}/move`, { method: "POST", body: { move, n }, userAuth: true }),
  chessResign: (id) => request(`/games/chess/match/${id}/resign`, { method: "POST", userAuth: true }),
  chessDraw: (id, take) => request(`/games/chess/match/${id}/draw`, { method: "POST", body: { take }, userAuth: true }),
  gameGuess: (game, day, id) => request(`/games/${game}/guess`, { method: "POST", body: { day, id }, userAuth: true }),
  newsArticle: (slug) => request(`/news/article/${encodeURIComponent(slug)}`),
  newsDeskAccess: () => request("/news/desk/access", { auth: true }),
  newsDesk: () => request("/news/desk", { auth: true }),
  newsDeskArticle: (id) => request(`/news/desk/${encodeURIComponent(id)}`, { auth: true }),
  createNewsArticle: (article) => request("/news/desk", { method: "POST", body: article, auth: true }),
  updateNewsArticle: (id, article) =>
    request(`/news/desk/${encodeURIComponent(id)}`, { method: "PUT", body: article, auth: true }),
  // The main story on the home page: an article id, or null for the newest.
  setNewsHomeLead: (id) => request("/news/desk/home-lead", { method: "PUT", body: { id }, auth: true }),
  deleteNewsArticle: (id) => request(`/news/desk/${encodeURIComponent(id)}`, { method: "DELETE", auth: true }),
  uploadNewsCover: async (file) => {
    const fd = new FormData();
    fd.append("file", await wholeFile(file), file.name);
    return request("/news/desk/cover", { method: "POST", body: fd, auth: true, form: true });
  },
  newsDeskRounds: () => request("/news/desk/rounds", { auth: true }),
  newsDeskRaces: () => request("/news/desk/races", { auth: true }),
  newsDeskDrivers: () => request("/news/desk/drivers", { auth: true }),
  newsByRace: (ids) => request(`/news/desk/by-race?ids=${ids.map(encodeURIComponent).join(",")}`, { auth: true }),
  createNewsRaceReports: (raceIds, publish) =>
    request("/news/desk/race-reports", { method: "POST", body: { raceIds, publish }, auth: true }),
  draftNewsRaceReport: (raceId) => request("/news/desk/race-report", { method: "POST", body: { raceId }, auth: true }),
  newsDeskSettings: () => request("/news/desk/settings", { auth: true }),
  saveNewsDeskSettings: (settings) => request("/news/desk/settings", { method: "PUT", body: settings, auth: true }),
  newsDeskMembers: (q) => request(`/news/desk/members?q=${encodeURIComponent(q)}`, { auth: true }),
  // Comments under an article. Read with the member's own token when there is
  // one (it says which comments are theirs), else the PIN token (so an admin
  // signed in that way can still tidy up); posting always takes a member.
  newsComments: (articleId, before = "") =>
    request(
      `/news/comments/${encodeURIComponent(articleId)}${before ? `?before=${encodeURIComponent(before)}` : ""}`,
      localStorage.getItem(USER_TOKEN_KEY) ? { userAuth: true } : { auth: true }
    ),
  postNewsComment: (articleId, comment) =>
    request(`/news/comments/${encodeURIComponent(articleId)}`, { method: "POST", body: comment, userAuth: true }),
  deleteNewsComment: (articleId, id) =>
    request(
      `/news/comments/${encodeURIComponent(articleId)}/${encodeURIComponent(id)}`,
      localStorage.getItem(USER_TOKEN_KEY) ? { method: "DELETE", userAuth: true } : { method: "DELETE", auth: true }
    ),
  // A reaction on the article or one of its comments, on or off again.
  reactNews: (articleId, target, id, emoji) =>
    request(`/news/reactions/${encodeURIComponent(articleId)}`, {
      method: "POST",
      body: { target, id, emoji },
      userAuth: true,
    }),
  // One more view of the article, signed in or not; answers { views }.
  viewNewsArticle: (articleId) => request(`/news/article/${encodeURIComponent(articleId)}/view`, { method: "POST" }),
  // `kind` "stickers" searches GIPHY's stickers instead of its GIFs.
  searchGifs: (q = "", kind = "gifs") => {
    const qs = new URLSearchParams();
    if (q) qs.set("q", q);
    if (kind === "stickers") qs.set("kind", "stickers");
    const s = qs.toString();
    return request(`/news/gifs${s ? `?${s}` : ""}`, { userAuth: true });
  },
  resolveGifLink: (link) => request("/news/gifs/resolve", { method: "POST", body: { link }, userAuth: true }),
  // The newcomer names who brought them in: a code, or the member's name.
  nameInviter: (name) => request("/tokens/invited-by", { method: "POST", body: { name }, userAuth: true }),
  // `text` is only read for the flair you write yourself (choice "custom").
  redeemToken: (itemKey, choice = null, text = null) =>
    request("/tokens/redeem", { method: "POST", body: { itemKey, choice, text }, userAuth: true }),
  tokenWall: () => request("/tokens/wall"),
  tokenLeaderboard: () => request("/tokens/leaderboard", { userAuth: true }),
  // The training week on its own, asked again every so often while the page
  // is open: somebody driving on a second screen watches the bar fill.
  tokenPractice: (series = null) =>
    request(`/tokens/practice${series ? `?series=${encodeURIComponent(series)}` : ""}`, { userAuth: true }),
  tokensStudio: () => request("/tokens/studio", { userAuth: true }),
  buyStudioItem: (itemId) => request("/tokens/studio/buy", { method: "POST", body: { itemId }, userAuth: true }),
  equipStudio: (body) => request("/tokens/studio/appearance", { method: "PUT", body, userAuth: true }),
  uploadStudioImage: (kind, file) => {
    const body = new FormData();
    body.append("file", file);
    return request(`/tokens/studio/image/${kind}`, { method: "POST", body, form: true, userAuth: true });
  },
  // Card designs unlock themselves, so this one answers with the design rather
  // than with an order for the league office.
  buyCardDesign: (key) => request("/tokens/card-design", { method: "POST", body: { key }, userAuth: true }),
  adminTokens: () => request("/admin/tokens", { auth: true }),
  saveTokenTuning: (body) => request("/admin/tokens/tuning", { method: "PUT", body, auth: true }),
  resetTokenTuning: () => request("/admin/tokens/tuning", { method: "DELETE", auth: true }),
  // The key the league's Discord bot signs with. Minted the first time it is
  // asked for, so this is also what creates it.
  tokenBotKey: () => request("/admin/tokens/activity-key", { auth: true }),
  // Everybody's Discord activity since the last F1 briefing, with the
  // multiplier it adds up to.
  tokenActivity: () => request("/admin/tokens/activity", { auth: true }),
  // One member's whole points history (what they earned or spent, and for what).
  tokenLedger: (discordId) => request(`/admin/tokens/ledger/${encodeURIComponent(discordId)}`, { auth: true }),
  setTokensEarning: (on) => request("/admin/tokens/earning", { method: "POST", body: { on }, auth: true }),
  setTokensMode: (mode) => request("/admin/tokens/enabled", { method: "POST", body: { mode }, auth: true }),
  setTokensEnabled: (enabled) =>
    request("/admin/tokens/enabled", { method: "POST", body: { enabled }, auth: true }),
  adjustTokens: (discordId, delta, note) =>
    request("/admin/tokens/adjust", { method: "POST", body: { discordId, delta, note }, auth: true }),
  removeTokenReferral: (discordId) =>
    request(`/admin/tokens/referral/${encodeURIComponent(discordId)}`, { method: "DELETE", auth: true }),
  updateTokenOrder: (id, body) =>
    request(`/admin/tokens/orders/${id}`, { method: "PATCH", body, auth: true }),

  // admin
  login: (pin) => request("/admin/login", { method: "POST", body: { pin } }),
  // raceId: the round the file is for, so its Driver-Market takeovers come
  // back even once the round is completed (the sprint after its feature).
  importRace: (file, raceId) => {
    const fd = new FormData();
    fd.append("file", file);
    // Driver matching happens against the season the admin is editing.
    const q = seasonQ(raceId ? `race=${encodeURIComponent(raceId)}` : "");
    return request(`/admin/races/import${q}`, { method: "POST", body: fd, auth: true, form: true });
  },
  remoteResults: (type = "RACE") => request(`/admin/results/remote?type=${type}`, { auth: true }),
  importRemoteResult: (id, raceId) =>
    request("/admin/results/remote/import", {
      method: "POST",
      body: { id, season: getSelectedSeason(), ...seriesBody(), ...(raceId ? { raceId } : {}) },
      auth: true,
    }),
  commitRace: (body) => request("/admin/races/commit", { method: "POST", body: { ...seriesBody(), ...body }, auth: true }),
  // Attach a qualifying JSON to an existing race (auto-matched, no review step).
  importQuali: (raceId, file) => {
    const fd = new FormData();
    fd.append("file", file);
    return request(`/admin/races/${raceId}/quali`, { method: "POST", body: fd, auth: true, form: true });
  },
  deleteQuali: (raceId) => request(`/admin/races/${raceId}/quali`, { method: "DELETE", auth: true }),
  // Same attach, but the QUALIFY JSON comes straight from the race server.
  importRemoteQuali: (raceId, remoteId) =>
    request(`/admin/races/${raceId}/quali`, { method: "POST", body: { remoteId }, auth: true }),
  // session:"SPRINT" — `id` is the event of a sprint+feature weekend and the
  // results are its sprint classification (created on first save).
  editResults: (id, results, { session } = {}) =>
    request(`/admin/races/${id}/results`, { method: "PUT", body: { results, session }, auth: true }),
  setDriverOfTheDay: (raceId, driverId, pickedBy) =>
    request(`/admin/races/${raceId}/driver-of-the-day`, { method: "PUT", body: { driverId, pickedBy }, auth: true }),
  // Manually recorded honours of a round (pole, fastest lap + optional time) —
  // built for archive rounds that have no imported data to derive them from.
  setRaceHonours: (raceId, body) =>
    request(`/admin/races/${raceId}/honours`, { method: "PUT", body, auth: true }),
  // Live "what would change" preview for unsaved results (no DB writes).
  previewRace: (body) =>
    request("/admin/races/preview", { method: "POST", body: { ...body, season: getSelectedSeason(), ...seriesBody() }, auth: true }),
  // Driver ratings with tunable weights — powers the admin ratings panel.
  ratingsPreview: (weights) =>
    request("/admin/ratings/preview", { method: "POST", body: { weights, season: getSelectedSeason(), ...seriesBody() }, auth: true }),
  ratingsWeights: () => request("/admin/ratings/weights", { auth: true }),
  saveRatingsWeights: (weights) =>
    request("/admin/ratings/weights", { method: "PUT", body: { weights }, auth: true }),
  createDriver: (body) => request("/admin/drivers", { method: "POST", body: { ...seriesBody(), ...body }, auth: true }),
  // The series' all-time driver database (one entry per person) + adding one
  // of those people into a team of the currently edited season.
  // The all-time driver database behind the roster builder's search fields.
  // `allSeries` widens it past the current series, which is the only way a
  // brand-new series can be built out of people who already race here.
  adminDriverDb: (allSeries = false) => {
    const q = seriesQ();
    return request(`/admin/driver-db${q}${allSeries ? `${q ? "&" : "?"}allSeries=1` : ""}`, { auth: true });
  },
  // Into a team, or — with no teams on the grid yet — into the season's Reserve
  // pool (pass seasonId instead of teamId).
  addDriverFromDb: (sourceDriverId, teamId, seasonId = null) =>
    request("/admin/drivers/from-db", {
      method: "POST",
      body: teamId ? { sourceDriverId, teamId } : { sourceDriverId, seasonId },
      auth: true,
    }),
  updateDriver: (id, body) => request(`/admin/drivers/${id}`, { method: "PUT", body, auth: true }),
  // Whether a newcomer who signs themselves up starts without Division 1 seats
  // on the Driver Market (in a season that runs Division 2). A reserve's own rule goes through
  // updateDriver as `reserveRule`.
  newDriverRule: () => request("/admin/reserve-rules/new-drivers", { auth: true }),
  setNewDriverRule: (noDiv1) => request("/admin/reserve-rules/new-drivers", { method: "PUT", body: { noDiv1 }, auth: true }),
  // Move a driver to another team, or into/out of the Reserve pool, in one
  // call: team and tier are set together from the target team, so they cannot
  // end up disagreeing. `teamId` is a team of the driver's own season, or the
  // literal "reserve". Rounds already driven keep the team they were driven
  // for and are not touched.
  // Record "this driver drives for this team from this round on". `preview`
  // writes nothing and answers with the rounds that would be re-attributed and
  // the constructor totals that would move, which the confirm dialog reads out.
  transferDriver: (id, teamId, fromRound, preview = false) =>
    request(`/admin/drivers/${id}/transfer`, { method: "POST", body: { teamId, fromRound, preview }, auth: true }),
  driverTransfers: (id) => request(`/admin/drivers/${id}/transfers`, { auth: true }),
  // Fold a duplicate row of the same driver into `keepId` (preview = dry run).
  // mainAccountId: the rows sit on two Discord accounts, join them as well
  // with this one as the main account.
  mergeDrivers: (keepId, dropId, preview = false, mainAccountId = null) =>
    request(`/admin/drivers/${keepId}/merge`, { method: "POST", body: { dropId, preview, mainAccountId }, auth: true }),
  removeDriverTransfer: (id, changeId, preview = false) =>
    request(`/admin/drivers/${id}/transfers/${changeId}${preview ? "?preview=1" : ""}`, { method: "DELETE", auth: true }),
  // Remove one driver row from its season. Without force the backend answers
  // 409 needsConfirm listing what would be deleted with it (attendance answers,
  // market entries); the UI confirms, then retries with force.
  deleteDriver: (id, force = false) =>
    request(`/admin/drivers/${id}${force ? "?force=1" : ""}`, { method: "DELETE", auth: true }),
  // Bulk removal: same two-step dance, but one confirm for the whole batch.
  // Without force the backend answers 409 with a per-driver report (who is
  // blocked by results, whose attendance answers would go); with force it
  // deletes every deletable row and skips the blocked ones.
  bulkDeleteDrivers: (ids, force = false) =>
    request("/admin/drivers/bulk-delete", { method: "POST", body: { ids, force }, auth: true }),
  changePin: (newPin) =>
    request("/admin/settings/pin", { method: "PUT", body: { newPin }, auth: true }),
  adminSecurity: () => request("/admin/security", { auth: true }),

  // discord + events (admin)
  getWebhook: () => request("/admin/discord/webhook", { auth: true }),
  setWebhook: (url) => request("/admin/discord/webhook", { method: "PUT", body: { url }, auth: true }),
  testWebhook: () => request("/admin/discord/test", { method: "POST", auth: true }),
  // The channel every new changelog entry is posted to by itself.
  getChangelogWebhook: () => request("/admin/discord/changelog-webhook", { auth: true }),
  setChangelogWebhook: (url) => request("/admin/discord/changelog-webhook", { method: "PUT", body: { url }, auth: true }),
  testChangelogWebhook: () => request("/admin/discord/changelog-test", { method: "POST", auth: true }),
  // results-channel webhook + the generated Discord results post (admin)
  getResultsWebhook: () => request("/admin/discord/results-webhook", { auth: true }),
  setResultsWebhook: (url) => request("/admin/discord/results-webhook", { method: "PUT", body: { url }, auth: true }),
  // The drivers' Discord role, pinged at the top of a results post.
  getResultsRole: () => request("/admin/discord/results-role", { auth: true }),
  setResultsRole: (roleId) => request("/admin/discord/results-role", { method: "PUT", body: { roleId }, auth: true }),
  // The origin rides along so the short version's link points at the site the
  // admin is on. In production it matches what the server would have worked out
  // anyway; in development it is the difference between a link to the site and
  // a link to the API port.
  getResultsPost: (raceId) =>
    request(`/admin/races/${raceId}/results-post?origin=${encodeURIComponent(window.location.origin)}`, {
      auth: true,
    }),
  // `images` (optional) is the round's poster, as one Blob or as the sheets it
  // was cut into: the podium and the top ten, then places eleven to twenty, the
  // same way the standings post attaches a long table. With any of them the
  // whole thing goes as multipart so Discord gets real attachments; with none
  // it is the plain JSON post it always was.
  sendResultsPost: (raceId, content, images = null) => {
    const path = `/admin/races/${raceId}/results-post`;
    const sheets = (Array.isArray(images) ? images : images ? [images] : []).filter(Boolean);
    if (!sheets.length) return request(path, { method: "POST", body: { content }, auth: true });
    const fd = new FormData();
    fd.append("content", content);
    sheets.forEach((b, i) => fd.append("images", b, `${raceId}-result-${i + 1}.png`));
    return request(path, { method: "POST", body: fd, auth: true, form: true });
  },
  // The championship table as a post: same channel, same two lengths. `upTo` is
  // the round it is frozen after, the same number the sheets are drawn from.
  // `of` picks the championship: "drivers" (with its group and reserve rule) or
  // "constructors" (with how many teams of each tier are on the sheet).
  getStandingsPost: (upTo = null, opts = {}) => {
    const q = [`origin=${encodeURIComponent(window.location.origin)}`];
    if (upTo) q.push(`upTo=${upTo}`);
    // Division 2's own tables (a season's second field).
    if (opts.division === 2) q.push("division=2");
    if (opts.of === "constructors") {
      q.push("of=constructors", `t1Rows=${opts.t1Rows || 5}`, `t2Rows=${opts.t2Rows || 8}`);
    } else {
      q.push(`tier=${encodeURIComponent(opts.tier || "all")}`);
      if (opts.withoutStarts) q.push("withoutStarts=1");
    }
    return request(`/admin/standings-post?${q.join("&")}`, { auth: true });
  },
  // `images` is the table's sheets as Blobs, in order. A long table is several
  // pictures on one message, so this always goes as multipart.
  sendStandingsPost: (content, images = []) => {
    const fd = new FormData();
    fd.append("content", content);
    images.forEach((b, i) => fd.append("images", b, `standings-${i + 1}.png`));
    return request("/admin/standings-post", { method: "POST", body: fd, auth: true, form: true });
  },
  createEvent: (body) => request("/admin/events", { method: "POST", body: { ...seriesBody(), ...body }, auth: true }),
  updateEvent: (id, body) => request(`/admin/events/${id}`, { method: "PUT", body, auth: true }),
  announceEvent: (id) => request(`/admin/events/${id}/announce`, { method: "POST", auth: true }),
  // force: also deletes a race that already has results (Edit-Results editor);
  // the backend writes a backup first.
  deleteEvent: (id, { force = false } = {}) =>
    request(`/admin/events/${id}${force ? "?force=1" : ""}`, { method: "DELETE", auth: true }),
  // Wipe only a round's stored results — the race stays on the calendar.
  clearRaceResults: (id) => request(`/admin/races/${id}/results`, { method: "DELETE", auth: true }),

  // series (admin) — the level above seasons. The slug is set at creation and
  // never changes (URL identity); renames only touch the name.
  adminSeries: () => request("/admin/series", { auth: true }),
  createSeries: (body) => request("/admin/series", { method: "POST", body, auth: true }),
  updateSeries: (id, body) => request(`/admin/series/${id}`, { method: "PUT", body, auth: true }),
  activateSeries: (id) => request(`/admin/series/${id}/activate`, { method: "POST", auth: true }),
  deleteSeries: (id, force = false) =>
    request(`/admin/series/${id}${force ? "?force=1" : ""}`, { method: "DELETE", auth: true }),
  // Series dark-mode logo mark (light mode always uses the shared default).
  uploadSeriesLogo: (id, file) => {
    const fd = new FormData();
    fd.append("file", file);
    return request(`/admin/series/${id}/logo`, { method: "POST", body: fd, auth: true, form: true });
  },
  clearSeriesLogo: (id) => request(`/admin/series/${id}/logo`, { method: "DELETE", auth: true }),
  // The series' films (MP4/WebM, up to 300 MB): kind "promo" = the promo
  // page's full film, "phone" = the same for a phone held upright (9:16),
  // "loop" = the main card's loop.
  uploadSeriesPromoVideo: (id, file, onProgress, kind = "promo") =>
    adminUploadWithProgress(`/admin/series/${id}/promo-video${kind === "promo" ? "" : `?kind=${kind}`}`, file, onProgress),
  clearSeriesPromoVideo: (id, kind = "promo") =>
    request(`/admin/series/${id}/promo-video${kind === "promo" ? "" : `?kind=${kind}`}`, { method: "DELETE", auth: true }),
  // Every page of a series as a pasted link shows it (Site -> Link previews).
  adminLinkPreviews: (id) => request(`/admin/series/${id}/link-previews`, { auth: true }),
  // A page's own link-preview title/description (blank = automatic).
  saveSeriesShareText: (id, page, body) =>
    request(`/admin/series/${id}/share-text/${page}`, { method: "PUT", body, auth: true }),
  // Series link-preview picture (og:image). No page = the series-wide one;
  // a page (attendance, drivers, …) = that page's own, which wins over it.
  uploadSeriesShareImage: (id, file, page = "") => {
    const fd = new FormData();
    fd.append("file", file);
    return request(`/admin/series/${id}/share-image${page ? `/${page}` : ""}`, { method: "POST", body: fd, auth: true, form: true });
  },
  clearSeriesShareImage: (id, page = "") =>
    request(`/admin/series/${id}/share-image${page ? `/${page}` : ""}`, { method: "DELETE", auth: true }),

  // seasons + teams (admin) — scoped to the series being edited
  adminSeasons: () => request(`/admin/seasons${seriesQ()}`, { auth: true }),
  createSeason: (body) => request("/admin/seasons", { method: "POST", body: { ...seriesBody(), ...body }, auth: true }),
  // Season awards, typed in by hand (Seasons tab).
  seasonAwards: (seasonId) => request(`/admin/seasons/${seasonId}/awards`, { auth: true }),
  createSeasonAward: (seasonId, body) =>
    request(`/admin/seasons/${seasonId}/awards`, { method: "POST", body, auth: true }),
  updateSeasonAward: (seasonId, awardId, body) =>
    request(`/admin/seasons/${seasonId}/awards/${awardId}`, { method: "PUT", body, auth: true }),
  deleteSeasonAward: (seasonId, awardId) =>
    request(`/admin/seasons/${seasonId}/awards/${awardId}`, { method: "DELETE", auth: true }),
  orderSeasonAwards: (seasonId, ids) =>
    request(`/admin/seasons/${seasonId}/awards/order`, { method: "PUT", body: { ids }, auth: true }),
  updateSeason: (id, body) => request(`/admin/seasons/${id}`, { method: "PUT", body, auth: true }),
  // Points the league sets by hand for a season: [{ driverId, adjust, override }].
  // The whole table goes in one call; a driver with both fields blank is cleared.
  updateSeasonManualPoints: (id, entries) =>
    request(`/admin/seasons/${id}/manual-points`, { method: "PUT", body: { entries }, auth: true }),
  deleteSeason: (id, force = false) =>
    request(`/admin/seasons/${id}${force ? "?force=1" : ""}`, { method: "DELETE", auth: true }),
  activateSeason: (id) => request(`/admin/seasons/${id}/activate`, { method: "POST", auth: true }),
  cloneTeams: (id, fromSeasonId) =>
    request(`/admin/seasons/${id}/clone-teams`, { method: "POST", body: { fromSeasonId }, auth: true }),
  cloneRoster: (id, fromSeasonId) =>
    request(`/admin/seasons/${id}/clone-roster`, { method: "POST", body: { fromSeasonId }, auth: true }),
  // The wizard's "who comes back?" list, and copying only the ticked people
  // (picks: [{ driverId, to: "team" | "reserve" }]). Teams come along as a whole.
  carryOverPreview: (id, fromSeasonId) =>
    request(`/admin/seasons/${id}/carry-over?from=${encodeURIComponent(fromSeasonId)}`, { auth: true }),
  // The teams step: { teams: [{ sourceId, tier }], newTeams: [{ name, tier, color }], division2 }.
  carryOverTeams: (id, fromSeasonId, plan) =>
    request(`/admin/seasons/${id}/carry-over/teams`, { method: "POST", body: { fromSeasonId, ...plan }, auth: true }),
  carryOver: (id, fromSeasonId, picks) =>
    request(`/admin/seasons/${id}/carry-over`, { method: "POST", body: { fromSeasonId, picks }, auth: true }),
  // Drivers into the teams THIS season already has, without touching the teams.
  // onlyActive: leave out whoever no longer races in the source season.
  cloneDrivers: (id, fromSeasonId, toReservePool = false, { onlyActive = false } = {}) =>
    request(`/admin/seasons/${id}/clone-drivers`, {
      method: "POST",
      body: { fromSeasonId, toReservePool, onlyActive },
      auth: true,
    }),
  // Every season of EVERY series (an explicit empty ?series= switches the
  // filter off), so the roster builder can take a grid from the other league.
  adminSeasonsAllSeries: () => request("/admin/seasons?series=", { auth: true }),
  // Home/Welcome main-card photo, per season.
  uploadSeasonHero: (id, file) => {
    const fd = new FormData();
    fd.append("file", file);
    return request(`/admin/seasons/${id}/hero`, { method: "POST", body: fd, auth: true, form: true });
  },
  clearSeasonHero: (id) => request(`/admin/seasons/${id}/hero`, { method: "DELETE", auth: true }),
  // Car image for the "coming soon" hero panel, per season.
  uploadSeasonCar: (id, file) => {
    const fd = new FormData();
    fd.append("file", file);
    return request(`/admin/seasons/${id}/car`, { method: "POST", body: fd, auth: true, form: true });
  },
  clearSeasonCar: (id) => request(`/admin/seasons/${id}/car`, { method: "DELETE", auth: true }),
  // The short film the "coming soon" main card plays while the season waits
  // for its opener.
  uploadSeasonPreviewLoop: (id, file, onProgress) =>
    adminUploadWithProgress(`/admin/seasons/${id}/preview-loop`, file, onProgress),
  clearSeasonPreviewLoop: (id) => request(`/admin/seasons/${id}/preview-loop`, { method: "DELETE", auth: true }),

  // The round's own main-card photo: what the Home hero wears while this round
  // is the latest one. Cleared = back to the season photo. The public side
  // reads it off the races list (heroImageUrl), so there is no public call.
  uploadRaceHero: (raceId, file) => {
    const fd = new FormData();
    fd.append("file", file);
    return request(`/admin/races/${raceId}/hero`, { method: "POST", body: fd, auth: true, form: true });
  },
  clearRaceHero: (raceId) => request(`/admin/races/${raceId}/hero`, { method: "DELETE", auth: true }),

  // Race photo gallery (admin). The public side reads the photos straight off
  // the round detail, so there is no public call here.
  racePhotos: (raceId) => request(`/admin/races/${raceId}/photos`, { auth: true }),
  // `silent` skips the "photos are up" bell — for filling in old galleries,
  // which is housekeeping rather than news.
  uploadRacePhotos: (raceId, files, silent = false) => {
    const fd = new FormData();
    for (const f of files) fd.append("files", f);
    return request(`/admin/races/${raceId}/photos${silent ? "?silent=1" : ""}`, {
      method: "POST",
      body: fd,
      auth: true,
      form: true,
    });
  },
  // Swap the file behind one photo, keeping its id, caption and position.
  replaceRacePhoto: (raceId, photoId, file) => {
    const fd = new FormData();
    fd.append("file", file);
    return request(`/admin/races/${raceId}/photos/${encodeURIComponent(photoId)}/replace`, {
      method: "POST",
      body: fd,
      auth: true,
      form: true,
    });
  },
  // The whole gallery in one call: order, captions and deletions. Anything left
  // out of the list is removed, file and all.
  saveRacePhotos: (raceId, photos) =>
    request(`/admin/races/${raceId}/photos`, {
      method: "PUT",
      body: { photos: photos.map((p) => ({ id: p.id, caption: p.caption || "" })) },
      auth: true,
    }),

  // health (admin): integrity check, backups, activity log
  integrity: () => request(`/admin/integrity${seasonQ()}`, { auth: true }),
  // Live memory breakdown (total vs JS data vs buffers) for Health.
  memory: () => request("/admin/memory", { auth: true }),
  // Full heap snapshot as a blob download. Same fetch-with-auth-header dance
  // as the backup zip: a plain <a href> couldn't send the admin token.
  downloadHeapSnapshot: async () => {
    const res = await fetch(`${BASE}/api/admin/memory/heap-snapshot`, {
      headers: { Authorization: `Bearer ${adminAuthToken()}` },
    });
    if (!res.ok) throw new Error(`Snapshot failed (${res.status})`);
    const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")?.[1];
    return { blob: await res.blob(), name: name || "heap.heapsnapshot" };
  },
  // Disk usage per area (race photos, downloads, backups, DB …) for Health.
  storage: () => request("/admin/storage", { auth: true }),
  backups: () => request("/admin/backups", { auth: true }),
  createBackup: () => request("/admin/backups", { method: "POST", auth: true }),
  deleteBackup: (file) => request(`/admin/backups/${encodeURIComponent(file)}`, { method: "DELETE", auth: true }),
  // Keep the newest `keep` snapshots, delete the rest.
  pruneBackups: (keep) => request("/admin/backups/prune", { method: "POST", body: { keep }, auth: true }),
  // Full backup (DB + uploads) as a zip blob. Fetched with the auth header and
  // saved by the caller — a plain <a href> couldn't send the admin token.
  downloadBackupZip: async () => {
    const res = await fetch(`${BASE}/api/admin/backups/download`, {
      headers: { Authorization: `Bearer ${adminAuthToken()}` },
    });
    if (!res.ok) throw new Error(`Backup download failed (${res.status})`);
    const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")?.[1];
    return { blob: await res.blob(), name: name || "nabs-full-backup.zip" };
  },
  activity: (filters = {}) => {
    const q = new URLSearchParams(Object.entries(filters).filter(([, v]) => v !== "" && v != null)).toString();
    return request(`/admin/activity${q ? `?${q}` : ""}`, { auth: true });
  },
  createTeam: (body) => request("/admin/teams", { method: "POST", body: { ...seriesBody(), ...body }, auth: true }),
  // Teams of every OTHER season in this series, for the "bring one over" search
  // next to Add team. `seasonId` is the season being edited.
  teamLibrary: (seasonId, q = "") =>
    request(`/admin/teams/library?seasonId=${encodeURIComponent(seasonId || "")}&q=${encodeURIComponent(q)}`, { auth: true }),
  // `division` (1 or 2): which division the copy races in; left out = the source's.
  importTeam: (fromTeamId, seasonId, division) =>
    request("/admin/teams/import", { method: "POST", body: { ...seriesBody(), fromTeamId, seasonId, division }, auth: true }),
  // Teams of the season without a logo that a team of the same name has one for.
  teamLogoMatches: (seasonId) =>
    request(`/admin/teams/logo-matches?seasonId=${encodeURIComponent(seasonId || "")}`, { auth: true }),
  fillTeamLogos: (seasonId) =>
    request("/admin/teams/fill-logos", { method: "POST", body: { ...seriesBody(), seasonId }, auth: true }),
  updateTeam: (id, body) => request(`/admin/teams/${id}`, { method: "PUT", body, auth: true }),
  // "Volvo Racing is the same team as Volvo" (lib/teamLineage.js).
  teamLinks: () => request(`/admin/team-links${seriesQ()}`, { auth: true }),
  saveTeamLinks: (links) => request("/admin/team-links", { method: "PUT", body: { links }, auth: true }),
  // `force` confirms the one thing the server won't remove behind your back:
  // the team's driver-market seat offers.
  deleteTeam: (id, force = false) =>
    request(`/admin/teams/${id}${force ? "?force=1" : ""}`, { method: "DELETE", auth: true }),
  uploadTeamLogo: async (id, file) => {
    const fd = new FormData();
    fd.append("file", await wholeFile(file));
    return request(`/admin/teams/${id}/logo`, { method: "POST", body: fd, auth: true, form: true });
  },

  // downloads — member-only catalogue (self-hosted AC files)
  downloads: () => request("/downloads", { userAuth: true }),
  // Exchange the session for a short-lived download URL, then let the browser
  // fetch the file directly (so big files stream with resume support).
  downloadTicket: (id) => request(`/downloads/${id}/ticket`, { method: "POST", userAuth: true }),

  // members (admin) — Discord login accounts: link/unlink to drivers, ban/unban
  adminMembers: () => request("/admin/members", { auth: true }),
  // Only the counts behind the Members tab's badge (cheap enough for every load).
  adminMembersPending: () => request("/admin/members/pending", { auth: true }),
  // Everything waiting on an admin as four numbers plus their sum. Drives the
  // dots outside the admin area, where pulling the lists themselves would be
  // four requests for a red circle.
  adminAttention: () => request(`/admin/attention${seriesQ()}`, { auth: true }),
  // The To do card's detail: every series' waiting server resets, who asked
  // to race, seats given back (routes/admin.js GET /todo).
  // The series rides along for the overdue rounds, which belong to the running
  // season of the series being edited.
  adminTodo: () => request(`/admin/todo${seriesQ()}`, { auth: true }),
  // Just "is a seat free and have I already asked for it" — the market list
  // itself is far too big to pull for a dot in the nav bar.
  marketAlert: () => request(`/market/alert${seriesQ()}`, { userAuth: true }),
  // The reserve who HOLDS a seat gives it back. Not the same as withdrawing
  // interest: an admin has already built a grid around them, so this reopens
  // the seat, clears their entry and tells the admins.
  standDownFromSeat: (offerId) => request(`/market/offer/${offerId}/stand-down`, { method: "POST", userAuth: true }),
  // Admin writes down a swap that was agreed on Discord.
  adminCreateOffer: (body) => request("/admin/market", { method: "POST", body, auth: true }),
  // How many seats are going begging, and how many of those the reserves have
  // been pointed at. The nudge on the members' side waits for this.
  adminMarketAnnounceState: () => request("/admin/market/announce", { auth: true }),
  adminMarketAnnounce: () => request("/admin/market/announce", { method: "POST", auth: true }),
  banMember: (discordId, banned, reason) =>
    request(`/admin/members/${discordId}/ban`, { method: "POST", body: { banned, reason }, auth: true }),
  linkMember: (discordId, driverId) =>
    request(`/admin/members/${discordId}/link`, { method: "POST", body: { driverId }, auth: true }),
  unlinkMember: (discordId) => request(`/admin/members/${discordId}/unlink`, { method: "POST", auth: true }),
  // A newcomer who signed themselves up: keep them (off the "New drivers"
  // list), or turn them away (their driver and answers go, lib/newcomers.js).
  keepMember: (discordId) => request(`/admin/members/${discordId}/keep`, { method: "POST", auth: true }),
  turnAwayMember: (discordId) => request(`/admin/members/${discordId}/turn-away`, { method: "POST", auth: true }),
  // One driver, two Discord accounts: `discordId` signs in as `mainId` from now on.
  setSecondAccount: (discordId, mainId) =>
    request(`/admin/members/${discordId}/second-account`, { method: "POST", body: { mainId }, auth: true }),
  clearSecondAccount: (discordId) =>
    request(`/admin/members/${discordId}/second-account`, { method: "DELETE", auth: true }),
  setMemberAdmin: (discordId, isAdmin) =>
    request(`/admin/members/${discordId}/admin`, { method: "POST", body: { isAdmin }, auth: true }),
  // Reads every incident report, and nothing else.
  setMemberRaceControl: (discordId, isRaceControl) =>
    request(`/admin/members/${discordId}/race-control`, { method: "POST", body: { isRaceControl }, auth: true }),
  setMemberGraphics: (discordId, isGraphics) =>
    request(`/admin/members/${discordId}/graphics`, { method: "POST", body: { isGraphics }, auth: true }),
  setMemberSteward: (discordId, isSteward) =>
    request(`/admin/members/${discordId}/steward`, { method: "POST", body: { isSteward }, auth: true }),
  createDriverFromMember: (discordId, body) =>
    request(`/admin/members/${discordId}/create-driver`, { method: "POST", body, auth: true }),

  // cross-season person links (admin) — group a person's per-season driver rows
  adminPersons: () => request("/admin/persons", { auth: true }),
  linkPersons: (driverIds) => request("/admin/persons/link", { method: "POST", body: { driverIds }, auth: true }),
  autoLinkPersons: () => request("/admin/persons/link-auto", { method: "POST", auth: true }),
  unlinkPerson: (driverId) => request("/admin/persons/unlink", { method: "POST", body: { driverId }, auth: true }),

  // downloads (admin)
  adminDownloads: () => request("/admin/downloads", { auth: true }),
  // Streams a (potentially huge) file into backend/downloads/. Uses XHR rather
  // than fetch so the UI can show real upload progress. onProgress(percent 0-100).
  uploadDownloadFile: (file, onProgress) => adminUploadWithProgress("/admin/downloads/upload", file, onProgress),
  createDownload: (body) => request("/admin/downloads", { method: "POST", body, auth: true }),
  updateDownload: (id, body) => request(`/admin/downloads/${id}`, { method: "PATCH", body, auth: true }),
  // `alsoFile` also removes the uploaded file from the server's disk.
  deleteDownload: (id, alsoFile = false) =>
    request(`/admin/downloads/${id}${alsoFile ? "?file=1" : ""}`, { method: "DELETE", auth: true }),
  // Files on disk no catalogue entry points at any more (the clean-up view).
  downloadOrphans: () => request("/admin/downloads/orphans", { auth: true }),
  deleteDownloadOrphan: (fileName) =>
    request(`/admin/downloads/orphans/${encodeURIComponent(fileName)}`, { method: "DELETE", auth: true }),

  // download folders (admin)
  createDownloadFolder: (body) => request("/admin/download-folders", { method: "POST", body, auth: true }),
  updateDownloadFolder: (id, body) => request(`/admin/download-folders/${id}`, { method: "PATCH", body, auth: true }),
  deleteDownloadFolder: (id) => request(`/admin/download-folders/${id}`, { method: "DELETE", auth: true }),

  // Hotlap videos of ONE event (admin). The circuit keeps its own list in
  // adminTrackInfo below; an event with its own laps shows those instead.
  adminRaceHotlaps: (id) => request(`/admin/races/${id}/hotlaps`, { auth: true }),
  // The raw result files on record for a round (feature and sprint), with
  // what each holds and which one the reports read.
  adminRaceArchive: (id) => request(`/admin/races/${id}/archive`, { auth: true }),
  saveRaceHotlaps: (id, videos) => request(`/admin/races/${id}/hotlaps`, { method: "PUT", body: { videos }, auth: true }),

  // Track info (admin): fun facts + custom map image per circuit
  adminTrackInfo: (key) => request(`/admin/tracks/${key}/info`, { auth: true }),
  saveTrackCountry: (key, country) => request(`/admin/tracks/${key}/country`, { method: "PUT", body: { country }, auth: true }),
  saveTrackInfo: (key, content) => request(`/admin/tracks/${key}/info`, { method: "PUT", body: { content }, auth: true }),
  // `series`: a slug uploads (or clears) that series' own map image, shown on
  // its pages only; null the shared image every other series shows.
  uploadTrackMap: (key, file, series = null) => {
    const fd = new FormData();
    fd.append("file", file);
    if (series) fd.append("series", series);
    return request(`/admin/tracks/${key}/map`, { method: "POST", body: fd, auth: true, form: true });
  },
  clearTrackMap: (key, series = null) =>
    request(`/admin/tracks/${key}/map${series ? `?series=${encodeURIComponent(series)}` : ""}`, { method: "DELETE", auth: true }),
  // The circuit's own outline, for a circuit the site has none of its own for.
  uploadTrackOutline: (key, file) => {
    const fd = new FormData();
    fd.append("file", file);
    return request(`/admin/tracks/${key}/outline`, { method: "POST", body: fd, auth: true, form: true });
  },
  // A picture for one corner's highlight on the live map -> { url }. It is on
  // the corner once saveTrackInfo stores that url on it.
  uploadCornerImage: (key, file) => {
    const fd = new FormData();
    fd.append("file", file);
    return request(`/admin/tracks/${key}/corner-image`, { method: "POST", body: fd, auth: true, form: true });
  },
  clearTrackOutline: (key) => request(`/admin/tracks/${key}/outline`, { method: "DELETE", auth: true }),

  // Incident reports. The member's own side: file one, read the threads you are
  // party to, write in them. Everything is scoped to the login server-side.
  //
  // userAuth, NOT auth. `auth` sends the PIN admin token when there is one, and
  // that token carries no Discord id — so an admin who happened to be signed in
  // to the admin area in the same browser could not file a report, and their
  // own thread list came back empty. These four are the MEMBER's endpoints and
  // must always travel as the member.
  createReport: (body) => request("/reports", { method: "POST", body, userAuth: true }),
  // The last few rounds by default; `all` asks for every round this account is
  // party to, which is the slow read and so is a button rather than the default.
  myReports: (all = false) => request(`/reports${all ? "?all=1" : ""}`, { userAuth: true }),
  report: (id) => request(`/reports/${id}`, { userAuth: true }),
  // Text, files, or both. Always multipart: one shape for the endpoint means
  // one code path on the server, and a message with a clip on it is the normal
  // case here rather than the exception.
  replyToReport: (id, body, files = []) => {
    const fd = new FormData();
    fd.append("body", body || "");
    for (const f of files) fd.append("files", f, f.name);
    return request(`/reports/${id}/messages`, { method: "POST", body: fd, userAuth: true, form: true });
  },
  // Taking back a report you filed, with the reason the stewards and the other
  // driver will read. Closes it; nothing is deleted.
  withdrawReport: (id, reason, note) =>
    request(`/reports/${id}/withdraw`, { method: "POST", body: { reason, note }, userAuth: true }),
  // The contacts AC recorded for you in one round, to pin a report to.
  reportRounds: () => request("/reports/rounds"),
  myRaceContacts: (raceId) => request(`/reports/contacts?raceId=${encodeURIComponent(raceId)}`, { userAuth: true }),
  // The office's side.
  // Series-scoped, like the rest of the admin: an incident belongs to a race,
  // and a race to one league. A report that names no round rides along in every
  // series (the server decides that, see adminSeriesScope).
  adminReports: () => request(`/admin/reports${seriesQ()}`, { auth: true }),
  adminReport: (id) => request(`/admin/reports/${id}`, { auth: true }),
  decideReport: (id, body) => request(`/admin/reports/${id}`, { method: "PUT", body, auth: true }),
  // Per driver, the contacts, wall hits, cuts and in-game penalties the result
  // files counted in one season of the edited series (its active one unless a
  // season number is given), with the reports that named them. `last` is 3 or
  // 5 for the latest rounds only, 0 for the whole season.
  incidentWatch: (season = null, last = 0) =>
    request(
      `/admin/incident-watch${andQ(seriesQ(), season != null ? `season=${season}` : "", last ? `last=${last}` : "")}`,
      { auth: true }
    ),
  // The stewards' own reply. NOT the member endpoint: a PIN admin has no
  // Discord login behind them, and that route works out who you are from your
  // account.
  adminReplyToReport: (id, body, files = []) => {
    const fd = new FormData();
    fd.append("body", body || "");
    for (const f of files) fd.append("files", f, f.name);
    // identityToken, so the drivers see WHICH steward wrote to them.
    return request(`/admin/reports/${id}/messages`, { method: "POST", body: fd, identityAuth: true, form: true });
  },
  // Saying who it was, on a report YOU filed that names nobody yet. The member
  // endpoint on purpose: an accusation belongs to the person making it.
  setReportAccused: (id, accusedDriverId) =>
    request(`/reports/${id}/accused`, { method: "PUT", body: { accusedDriverId }, userAuth: true }),
  // The same thing from the desk, for the in-game presses that name nobody: the
  // app knows who pressed the button and not who they are complaining about,
  // and the driver who pressed it is not always the one who comes back to the
  // site. The desk can also CORRECT a name that is already there (both drivers
  // are told); the member route above stays once-only.
  setReportAccusedAdmin: (id, accusedDriverId) =>
    request(`/admin/reports/${id}/accused`, { method: "PUT", body: { accusedDriverId }, auth: true }),
  // The same incident, about one more driver: files a linked sibling report so
  // each driver keeps their own private thread and their own decision.
  splitReport: (id, accusedDriverId) =>
    request(`/admin/reports/${id}/split`, { method: "POST", body: { accusedDriverId }, auth: true }),
  // By roster driver where possible; the raw Discord id stays for somebody who
  // is not on any roster.
  addReportViewer: (id, body) => request(`/admin/reports/${id}/viewers`, { method: "POST", body, auth: true }),
  removeReportViewer: (id, discordId) =>
    request(`/admin/reports/${id}/viewers/${discordId}`, { method: "DELETE", auth: true }),
  // Shutting somebody out of ONE thread: stronger than removing a viewer,
  // because it beats being the reporter or the driver the report names. The
  // thread stops existing for them.
  blockFromReport: (id, body) => request(`/admin/reports/${id}/blocks`, { method: "POST", body, auth: true }),
  unblockFromReport: (id, discordId) =>
    request(`/admin/reports/${id}/blocks/${discordId}`, { method: "DELETE", auth: true }),
  deleteReport: (id) => request(`/admin/reports/${id}`, { method: "DELETE", auth: true }),
  deleteReports: (ids) => request("/admin/reports/bulk-delete", { method: "POST", body: { ids }, auth: true }),
  // What the stewards decided for one round, and how much of it has already
  // been written into the classification. The results editor fills the rest in.
  raceReportPenalties: (raceId) => request(`/admin/races/${raceId}/report-penalties`, { auth: true }),
  // "Those seconds are in the table now." Sent after a save has gone through,
  // never before — see routes/admin.js.
  markReportPenaltiesApplied: (raceId, reportIds) =>
    request(`/admin/races/${raceId}/report-penalties/applied`, { method: "POST", body: { reportIds }, auth: true }),
  // The in-game app's key. Saving one switches in-game reporting on.
  // How long a decided report keeps its pictures.
  reportRetention: () => request("/admin/reports-retention", { auth: true }),
  setReportRetention: (days) =>
    request("/admin/reports-retention", { method: "PUT", body: { days }, auth: true }),
  reportIngest: () => request("/admin/reports-ingest", { auth: true }),
  setReportIngest: (enabled) =>
    request("/admin/reports-ingest", { method: "PUT", body: { enabled }, auth: true }),
  // The in-game telemetry recorder's key — same on/off contract as above, and
  // ONE PER SERIES: each league races on its own server and pastes its own
  // line into it, which is how their laps are told apart. The series being
  // edited in the admin bar rides along.
  telemetryIngest: () => request(`/admin/telemetry-ingest${seriesQ()}`, { auth: true }),
  // `key` optional: a given key instead of a freshly minted one, for when the
  // race server's config was written before the site had one.
  setTelemetryIngest: (enabled, key) =>
    request(`/admin/telemetry-ingest${seriesQ()}`, { method: "PUT", body: { enabled, key }, auth: true }),
  // Is anything actually arriving for this series: script downloads, laps,
  // refusals with their reasons. Polled by the admin card while it is open, so
  // it stays cheap on the server side (counters in memory, file names on disk,
  // nothing parsed).
  telemetryActivity: () => request(`/admin/telemetry-activity${seriesQ()}`, { auth: true }),
  // Recorded telemetry laps (public reads; the /tools comparison).
  // Who may read a lap is a switch, not a deploy: admins only until the league
  // flips it, everyone after (backend: lib/telemetryAccess.js). The token rides
  // along either way — it is required in the first state and ignored in the
  // second, so one call works in both.
  telemetryIsPublic: () => request("/settings/telemetry"),
  telemetryVisibility: () => request("/admin/telemetry-visibility", { auth: true }),
  setTelemetryVisibility: (isPublic) =>
    request("/admin/telemetry-visibility", { method: "PUT", body: { public: isPublic }, auth: true }),
  // The Widgets section of the profile: admins only until an admin opens it to
  // everyone (backend lib/widgetsPage.js).
  widgetsPageIsPublic: () => request("/settings/widgets"),
  widgetsVisibility: () => request("/admin/widgets-visibility", { auth: true }),
  setWidgetsVisibility: (isPublic) =>
    request("/admin/widgets-visibility", { method: "PUT", body: { public: isPublic }, auth: true }),
  setAndroidWidgetsVisibility: (isPublic) =>
    request("/admin/widgets-visibility", { method: "PUT", body: { androidPublic: isPublic }, auth: true }),
  // Series- and season-scoped, through the same switchers the rest of the site
  // uses: every league has its own store, and inside it the league runs
  // different cars each season, so a lap only means something inside one.
  // Without a season the endpoints answer for the season running now, which is
  // what a reader who has not touched the switcher wants. `series` is the
  // comparison card's own pick (telemetryQ above); omitted, the viewed series.
  telemetryTracks: (series = null) => request(`/telemetry-laps${telemetryQ(series)}`, { auth: true }),
  // The track's real outline, when the server manager publishes one. 404 is a
  // normal answer and means "draw the lap's own shape instead".
  telemetryTrackMap: (trackKey, series = null) => request(`/telemetry-laps/${trackKey}/map${telemetryQ(series)}`, { auth: true }),
  telemetryTrackRoad: (trackKey, series = null) => request(`/telemetry-laps/${trackKey}/road${telemetryQ(series)}`, { auth: true }),
  telemetryLaps: (trackKey, series = null) => request(`/telemetry-laps/${trackKey}${telemetryQ(series)}`, { auth: true }),
  // The signed-in member's newest lap and the lap to read it against, for the
  // live page's Telemetry button (hooks/useTelemetryNews.js).
  telemetryMyLatest: (series = null) => request(`/telemetry-laps/me/latest${telemetryQ(series)}`, { userAuth: true }),
  // A driver has up to three laps per track; `lapId` is the lap time in ms.
  // Omitted, the endpoint answers with their fastest, which is what this call
  // meant when everybody had exactly one.
  telemetryLap: (trackKey, steamId, lapId = null, series = null) =>
    request(`/telemetry-laps/${trackKey}/${steamId}${lapId ? `/${lapId}` : ""}${telemetryQ(series)}`, { auth: true }),
  // Take one recorded lap out of the store (admins only; the backend checks).
  // Carries the same scope as the reads above, so the lap removed is the lap
  // on screen: the series the card is on, and the season the switcher names
  // when it names one.
  deleteTelemetryLap: (trackKey, steamId, lapId, series = null) =>
    request(`/admin/telemetry-laps/${trackKey}/${steamId}/${lapId}${telemetryQ(series)}`, { method: "DELETE", auth: true }),

  // Cars and wide wordmarks for the shareable result graphic, per team.
  teamArt: () => request("/admin/team-art", { auth: true }),
  // The same two reads for members with the graphics role, who are no admins.
  graphicsMe: () => request("/graphics/me", { userAuth: true }),
  graphicsTeamArt: () => request("/graphics/team-art", { userAuth: true }),
  graphicsPosterFraming: () => request("/graphics/poster-framing", { userAuth: true }),
  uploadTeamArt: async (teamId, kind, file) => {
    const fd = new FormData();
    fd.append("file", await wholeFile(file));
    return request(`/admin/team-art/${teamId}/${kind}`, { method: "POST", body: fd, auth: true, form: true });
  },
  // The flag a team flies on the constructors poster ("" clears it).
  setTeamCountry: (teamId, country) =>
    request(`/admin/team-art/${teamId}/country`, { method: "PUT", body: { country }, auth: true }).then((r) => r.art),
  clearTeamArt: (teamId, kind) =>
    request(`/admin/team-art/${teamId}/${kind}`, { method: "DELETE", auth: true }).then((r) => r.art),
  // How those cars are cropped in the podium tiles — { zoom, x, y }, one set for
  // all three — plus the framings saved under a name. The PUT patches, so
  // sending only the numbers leaves the presets alone and vice versa.
  posterFraming: () => request("/admin/poster-framing", { auth: true }),
  setPosterFraming: (patch) => request("/admin/poster-framing", { method: "PUT", body: patch, auth: true }),

  // Who answered what for the races that have already run (season-scoped).
  attendanceHistory: () => request(`/admin/attendance-history${seasonQ()}`, { auth: true }),
  // The other side of it, for ONE upcoming race: who is still silent.
  attendanceMissing: (raceId) =>
    request(`/admin/attendance-missing?raceId=${encodeURIComponent(raceId)}`, { auth: true }),
  // Who's in for the next races but not in the briefing channel (all series).
  adminBriefing: () => request("/admin/briefing", { auth: true }),
  // "Start now" (on) / "Stop": the bot watches the channel for the next hour.
  adminBriefingWatch: (on) => request("/admin/briefing/watch", { method: "POST", body: { on }, auth: true }),
  // The season read down the other way: every driver against every round, so a
  // roster that has quietly stopped racing can be seen at all (season-scoped).
  attendanceActivity: () => request(`/admin/attendance-activity${seasonQ()}`, { auth: true }),
  // The one thing on that page that is written: the staff's own verdict on a
  // driver's season. null clears it back to "nobody has decided yet".
  setDriverProgress: (driverId, progress) =>
    request(`/admin/drivers/${driverId}/progress`, { method: "PUT", body: { progress }, auth: true }),

  // Per-race sign-up switch (auto / forced open / forced closed).
  attendanceGates: () => request("/admin/attendance-gates", { auth: true }),
  setAttendanceGate: (raceId, state) =>
    request(`/admin/races/${raceId}/attendance`, { method: "PUT", body: { state }, auth: true }),
  // Whether the race is on the attendance page at all — a separate switch from
  // the gate above, so hiding a race doesn't forget its open/closed setting.
  setAttendanceVisible: (raceId, hidden) =>
    request(`/admin/races/${raceId}/attendance-visibility`, { method: "PUT", body: { hidden }, auth: true }),
  // How many seats the sign-up counts up to, for this series. Saving it also
  // stamps every round that has not been run yet.
  attendanceGrid: () => request(`/admin/attendance-grid${seriesQ()}`, { auth: true }),
  // `size2` is Division 2's grid ("" = same as the main one); left out, it
  // stays as it is.
  saveAttendanceGrid: (size, size2) =>
    request(`/admin/attendance-grid${seriesQ()}`, {
      method: "PUT",
      body: size2 === undefined ? { size } : { size, size2 },
      auth: true,
    }),

  // Race Info page content (public read + admin edit)
  // Per series: a special event has a Race Info page of its own.
  raceInfo: () => request(`/settings/race-info${seriesQ()}`, { auth: true }),
  adminRaceInfo: () => request(`/admin/race-info${seriesQ()}`, { auth: true }),
  saveRaceInfo: (content) => request(`/admin/race-info${seriesQ()}`, { method: "PUT", body: { content }, auth: true }),

  // Privacy page: who is responsible, and the app's name (public read + admin edit)
  // The changelog's commit count and the entries of merged pull requests,
  // read off GitHub by the server (the hand-written history is in the bundle).
  changelog: () => request("/changelog"),
  privacyInfo: () => request("/settings/privacy"),
  adminPrivacyInfo: () => request("/admin/privacy-info", { auth: true }),
  savePrivacyInfo: (info) => request("/admin/privacy-info", { method: "PUT", body: { info }, auth: true }),
  // Package name + signing fingerprints, which /.well-known/assetlinks.json is
  // built from (admin only: the file itself is public).
  adminAndroidApp: () => request("/admin/android-app", { auth: true }),
  saveAndroidApp: (info) => request("/admin/android-app", { method: "PUT", body: { info }, auth: true }),

  // Welcome-page FAQ (public read + admin edit)
  welcomeFaq: () => request("/settings/welcome-faq"),
  adminWelcomeFaq: () => request("/admin/welcome-faq", { auth: true }),
  saveWelcomeFaq: (content) => request("/admin/welcome-faq", { method: "PUT", body: { content }, auth: true }),
  helpFaq: () => request("/settings/help"),
  adminHelpFaq: () => request("/admin/help", { auth: true }),
  saveHelpFaq: (content) => request("/admin/help", { method: "PUT", body: { content }, auth: true }),

  // season-scoped reads by explicit season number (used by the admin editor)
  teamsForSeason: (n) => request(`/teams${seasonParam(n)}`),
  racesForSeason: (n) => request(`/races${seasonParam(n)}`),
};
