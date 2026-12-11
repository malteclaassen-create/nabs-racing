// Live timing relay for the Assetto Corsa Server Manager.
//
// The server manager (e.g. https://nabs1.emperorservers.com) streams its live
// data over a WebSocket at /api/race-control, but it rejects cross-origin
// browsers (403 unless the Origin header matches its own host). So we cannot
// connect from the browser directly. Instead this backend holds one upstream
// connection PER RACE SERVER (with the right Origin), keeps each server's
// latest state in memory, and re-broadcasts a clean, throttled "timing board"
// to our own frontend clients over /api/live/ws.
//
// Multi-server: the league runs more than one server (see lib/liveServers.js).
// Every configured server gets its own relay (all the per-session state below
// lives in a per-relay closure); which server a CLIENT follows is decided by
// the series it passes on the WS URL (?series=<slug>), via the admin-managed
// series → server assignment. No series/param = the first server, exactly the
// old single-server behaviour.
//
// Upstream protocol (reverse-engineered from server-manager.js v2.4.15):
//   EventType 200 — full status snapshot (sent on connect + every ~30s).
//                   Carries SessionInfo, TrackInfo, ConnectedDrivers and, per
//                   driver, Cars[carModel] with BestLap/LastLap/NumLaps/
//                   TopSpeedBestLap (lap times are in NANOseconds).
//   EventType 53  — high-frequency per-car telemetry (RacePosition, Gap,
//                   IsInPits, DRSActive, NumPits, NormalisedSplinePos…).
//   EventType 57  — chat (ignored).
import { WebSocketServer, WebSocket } from "ws";
import { createHash, randomBytes } from "node:crypto";
import prisma from "../lib/prisma.js";
import { LIVE_SERVERS, DEFAULT_SERVER_KEY, NO_SERVER, serverKeyForSeries, isValidServerKey } from "../lib/liveServers.js";
import { parkLaps, markNotified } from "../lib/liveResetKeep.js";
import { notifyAdminsServerReset } from "../lib/notifications.js";
import { ON_RAILWAY } from "../lib/deployment.js";
import * as pitRecorder from "./pitRecorder.js";
import { createDeltaTracker } from "./liveDelta.js";
import { createGapTracker } from "./liveGaps.js";
import * as liveIncidents from "./liveIncidents.js";
import { buildTrackMask } from "../lib/trackMask.js";
import { createPitFilter, speedKmhOf } from "./pitFlag.js";
import { createPitLossLearner } from "../lib/pitLoss.js";
import { trackKeyOf } from "../lib/telemetryLaps.js";
import { currentBests, setBoardScopes, boardScopes, baseTrackOf } from "../lib/liveBestLaps.js";
import { noteBoard, sectorLinesFor } from "../lib/sectorLines.js";
import { dropImpossibleSectors } from "../lib/impossibleSectors.js";
import { repairCumulativeSplits } from "../lib/cumulativeSplits.js";
import { notePracticeLap as noteTrainingLap, readLapMark, writeLapMark, lapsSinceMark } from "../lib/practiceTokens.js";
import { blockedKeysForScopes, blockKey } from "../lib/liveLapBlocks.js";
import { createCleanLapWatch } from "../lib/sessionCleanLaps.js";
import { dbListSeries } from "../lib/series.js";
import { resolveSeason } from "./seasonService.js";
import { readLiveServerMap, serverAssignment } from "../lib/liveServers.js";

// ---------------------------------------------------------------------------
// Public driver id for the live board.
//
// Assetto Corsa identifies a driver by their SteamID64, and that is what the
// upstream server manager sends us as the GUID. lib/privacy.js is explicit that
// a Steam id must never reach a public response — the league is pseudonymous,
// and a Steam profile usually carries the real name and the friend list. The
// roster endpoint strips it; the live board, which anyone can open without
// signing in, was handing it out for every driver on track next to their name.
//
// The frontend only ever uses this value as an identity key: React keys, the
// flip-animation id, and the track map's per-car state. It never sends it back
// and never matches a driver with it (that is done by the entry's driverIds and
// its name, see refreshSteamIdentities). So a stable stand-in is all it needs.
//
// The salt is required, not decoration: a SteamID64 is "7656119" plus ten
// digits, so an unsalted hash is a ten-digit brute force and reverses in
// seconds. Random per process start means the ids change on restart, which
// costs nothing — the board simply re-keys its rows on the next frame.
const PUBLIC_ID_SALT = randomBytes(16).toString("hex");
const publicIdCache = new Map(); // real guid -> public id (hashing runs per driver, not per frame)
// Ceiling on that cache. It is keyed by Steam id and nothing ever removed an
// entry, so every driver who has touched any of the league's servers since the
// process started stayed in it for the process's lifetime. Five thousand is far
// beyond anything the league will see in one run of the server (a grid is under
// forty), so in practice nothing is ever evicted — and an eviction costs
// nothing anyway: the id is a pure function of the salt and the guid, so a
// re-hash hands back the exact same value. Oldest out first (a Map iterates in
// insertion order).
const PUBLIC_ID_CACHE_MAX = 5000;

// Exported for the admin card: a row it can hand back to say "this lap", with
// no Steam id anywhere in the response (lib/privacy.js). realGuidForPublicId
// below walks it back, and it always can — the id was hashed a moment ago.
export function publicDriverId(guid) {
  if (!guid) return guid;
  let id = publicIdCache.get(guid);
  if (!id) {
    id = createHash("sha256").update(PUBLIC_ID_SALT).update(String(guid)).digest("hex").slice(0, 16);
    if (publicIdCache.size >= PUBLIC_ID_CACHE_MAX) publicIdCache.delete(publicIdCache.keys().next().value);
    publicIdCache.set(guid, id);
  }
  return id;
}

// The pseudonym walked BACKWARDS, for backend-internal callers only (the live
// championship projection matches board entries to season drivers by their
// stored Steam id, the same certain identity the result import prefers over
// any name). The hash is one-way by design, so this scans the cache — every
// id on a board came through publicDriverId, so the guid is in there unless
// the process restarted since that board was built (a frozen result held
// across a restart), in which case the caller falls back to name matching.
// The real guid must never leave the building: it feeds a database lookup,
// not a response.
export function realGuidForPublicId(publicId) {
  if (!publicId) return null;
  for (const [guid, id] of publicIdCache) if (id === publicId) return guid;
  return null;
}

// Which roster rows a car on the board belongs to, by Steam id. The page used
// to tell who somebody was from the name they typed into the game alone, and
// that name drifts from the roster without anyone saying so: Manro45GT races as
// "Menry Cespedes", which matches neither his roster name nor his Discord one,
// and stood on the board with no flag and his car where his team should be.
// The result import has long stored each driver's Steam id (Driver.steamId), so
// the board says outright which rows a car is — every row with that Steam id,
// plus every row linked to one of them as the same person (PersonLink), so a
// new season's row the import has not stamped yet is still found through last
// season's. Driver ids are public already (the roster endpoint lists them);
// the Steam id itself stays here.
//
// Read in raw SQL: steamId and PersonLink are both raw-managed (see the schema
// and lib/persons.js), so the generated client may not know them.
let driverIdsBySteam = new Map(); // steam id -> sorted driver ids

export async function refreshSteamIdentities(db = prisma) {
  try {
    const stamped = await db.$queryRawUnsafe(
      `SELECT "id", "steamId" FROM "Driver" WHERE "steamId" IS NOT NULL AND "steamId" <> ''`
    );
    let links = [];
    try {
      links = await db.$queryRawUnsafe(`SELECT "personId", "driverId" FROM "PersonLink"`);
    } catch {
      /* no PersonLink table yet: the stamped rows alone */
    }
    driverIdsBySteam = buildSteamIdentities(stamped, links);
  } catch (e) {
    // The last good map stays; the page falls back to the name for anyone new.
    console.warn("[live] steam identities not refreshed:", e?.message || e);
  }
}

function buildSteamIdentities(stamped, links) {
  const personOf = new Map();
  const rowsOf = new Map();
  for (const l of links || []) {
    personOf.set(l.driverId, l.personId);
    if (!rowsOf.has(l.personId)) rowsOf.set(l.personId, []);
    rowsOf.get(l.personId).push(l.driverId);
  }
  const bySteam = new Map();
  for (const r of stamped || []) {
    const steam = String(r.steamId);
    if (!bySteam.has(steam)) bySteam.set(steam, new Set());
    const ids = bySteam.get(steam);
    ids.add(r.id);
    const person = personOf.get(r.id);
    if (person) for (const id of rowsOf.get(person)) ids.add(id);
  }
  return new Map([...bySteam].map(([steam, ids]) => [steam, [...ids].sort()]));
}

function driverIdsForGuid(guid) {
  return (guid && driverIdsBySteam.get(String(guid))) || [];
}

const BROADCAST_MS = 700; // how often we push a fresh board to frontend clients
// The map's own fast-lane. The race server sends every car's position five
// times a second, and the 700ms board passed on one in three or four of them:
// the map drew each car most of a second behind where it was and cut every
// corner with a straight line between two far-apart points. So a viewer whose
// page shows the map ({positions: true} on the socket) also gets the cars that
// moved, as a small frame of [id, x, z, spline, age] rows, at the race server's
// own pace. A full grid is ~1.5 kB a frame next to the board's ~45 kB.
const POSITIONS_MS = 200;
// The race server's own pace for one car's telemetry (measured: 200ms, like a
// metronome), the readings kept per car between two frames (ten seconds of
// them), and the widest step readings that arrived together are spread to
// before they count as a car that was away rather than a connection that
// stalled. See takePositions.
const POSITIONS_UPSTREAM_MS = 200;
const POSITIONS_KEPT = 50;
const POSITIONS_SPREAD_MAX_MS = 1000;
const POSITIONS_BACKLOG_MS = 2000;
// Positions are worth something only while they are fresh, so a viewer still
// holding a backlog skips frames instead of queueing them; the next one
// carries the cars' newest positions anyway. Far under MAX_BUFFERED_BYTES: the
// board decides when a socket is dead, this only stops adding to the pile.
const POSITIONS_MAX_BUFFERED = 64 * 1024;
// …but only when the board actually says something new (see the broadcast
// loop). A board that has not moved is still WORTH sending now and then, both
// as a sign of life and because nothing else re-syncs a viewer whose socket
// swallowed a frame — so this is the longest a viewer may go without one.
//
// The number has to sit well under what the live page treats as a gap. The page
// has no arrival timer of its own (useLiveTiming only reacts to messages), and
// the strictest related value on that side is LIVE_GRACE_MS = 40s, the window
// it holds a board for after the feed reports itself down. Fifteen seconds is
// comfortably under half of it, and it also keeps getBoard() being called often
// enough to expire a finished race's frozen result on time.
const KEEPALIVE_MS = 15000;
// How long a finished race's final classification stays on the board after the
// server has already cycled on to the next session. Born after the first race
// of season 8 (2026-08-07): the sim flips back to practice moments after the
// flag, and the result vanished mid-celebration. A fresh RACE session starting
// releases the hold early — a new race is never hidden behind an old one.
const RESULT_HOLD_MS = 15 * 60 * 1000;
// The hold is for the crowd still on the server after the flag, and it must
// never sit in front of a session that has actually begun: a new race or a
// qualifying releases it at once (getBoard), and a practice in which somebody
// is out on track — not parked in the garage, which is what the finishers do
// while they wait for the result — keeps it only this much longer. Long
// enough for the cool-down lap; short enough that a spontaneous evening
// (a restart, a practice run after the race, nothing announced) is not stuck
// behind the last result for a quarter of an hour.
const COOLDOWN_HOLD_MS = 3 * 60 * 1000;
// Quiet servers (nobody on track) only send the full snapshot every ~30s and
// no per-car telemetry in between, so the stale threshold must sit comfortably
// above that gap or the badge flaps to "Reconnecting" between snapshots.
const STALE_MS = 75000; // no upstream message for this long => mark stale
// A race or qualifying that has sent NOTHING for this long is over, whatever
// the last snapshot said. Born after Baku, 2026-09-18: the server went quiet
// after the flag without ever sending the session-change snapshot the result
// hold waits for, so a board from mid-race — safety car out, eight laps to
// go, 36 "on track" — stood on the live page for two hours. Far above any
// pause a running session produces (a red flag still streams snapshots), and
// far below the two hours it took to notice.
const SILENCE_ENDS_SESSION_MS = 5 * 60 * 1000;
// The longest a session could plausibly have been running. A reading past this
// is not a long race, it is an anchor left over from something else.
const MAX_SESSION_S = 6 * 60 * 60;
// How often to ping the race server, and (times two) how long an unanswered
// socket may hang around before it is dropped as dead. Well above the stale
// threshold on purpose: silence is normal and only means "nothing is happening",
// while an unanswered ping means the server is not there at all.
const HEARTBEAT_MS = 30000;
// A stalled socket, as opposed to a quiet one. While anybody is on the server
// the race server streams every car five times a second, so a socket that has
// already carried telemetry and then goes this long without a single message
// is stuck, not idle. Measured on 2026-12-11 during a qualifying at Zandvoort:
// the race server sent like a metronome to any other listener, while ours got
// it in bunches after pauses of one to four seconds, and once nothing for 46
// seconds. A stuck TCP connection waits longer and longer before it tries
// again, so after this long a new connection is quicker than waiting it out.
// The heartbeat above only notices after a minute. Only armed once THIS socket
// has seen telemetry, so an empty server (no cars, no telemetry) is never torn
// down over and over: at most once, when the last driver leaves.
const UPSTREAM_STALL_MS = 6000;
// How often the stall watch looks, and how often it writes its summary of the
// pauses it saw (see noteUpstreamGap) to the log while cars are streaming.
const STALL_CHECK_MS = 1000;
const GAP_REPORT_MS = 5 * 60 * 1000;
// The same idea for the sockets on the OTHER side — the viewers. The upstream
// connection has had a heartbeat since the day a dead race server could freeze
// the board; the viewer sockets never got one, and they need it for the mirror
// image of the same reason. A phone that walks out of wifi mid-race sends no
// close frame, so its socket sits in wss.clients at readyState OPEN until the
// operating system gives up on the TCP entry, and every broadcast keeps writing
// a board into it. Over a race night that is the shape of a slow memory climb:
// growth in buffered payloads rather than in the JS heap, which is exactly why
// a heap snapshot of the 2026-08-07 climb showed nothing worth looking at.
//
// Browsers answer a ping frame themselves, at the protocol level, without the
// page knowing — so unlike the race server upstream, silence here really does
// mean gone. Two missed rounds before dropping, and the live page reconnects on
// its own with backoff, so the cost of being wrong is a blink.
const CLIENT_HEARTBEAT_MS = 30000;
// A board is a few kB and a healthy socket drains it long before the next tick,
// so anything holding this much has stopped draining altogether: at the ~60-85
// kB/s a full grid generates, a megabyte is a good quarter minute of writing
// into a socket nobody is reading. Far enough above a momentary spike on a slow
// phone to never catch a real viewer.
const MAX_BUFFERED_BYTES = 1024 * 1024;

// Demo board (fabricated cars, moving splines, stint histories) so the track
// map and strategy views can be seen working when no real session is on. It is
// gated OFF anywhere deployed exactly so real visitors can never be shown fake
// timing: a client only receives it when it asks (?demo=1 on the WS URL) AND
// this server allows it. Allowed only when explicitly opted in (LIVE_TIMING_DEMO
// =1) or on a plain local dev box — anything running on Railway (which injects
// RAILWAY_* vars) is treated as live, even if NODE_ENV happens to be unset.
// ON_RAILWAY comes from lib/deployment.js now (it was a third copy of the same
// probe). Deliberately NOT the broader IS_DEPLOYED: the demo board should stay
// reachable on a tunnelled preview build, which carries an https CORS origin.
const DEMO_ENABLED =
  process.env.LIVE_TIMING_DEMO === "1" ||
  (process.env.NODE_ENV !== "production" && !ON_RAILWAY);
const DEMO_RACE_LAPS = 30; // the fabricated race's distance (drives the strategy axis)
const DEMO_START_LAP = 6; // laps already done when the demo race comes on air
const DEMO_LOOP_S = 20 * 60; // then it starts over (about 15 laps later)

const nsToMs = (ns) => (typeof ns === "number" && ns > 0 ? Math.round(ns / 1e6) : null);
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const round1 = (v) => (typeof v === "number" ? Math.round(v * 10) / 10 : null);

const PNG_SIG = "89504e47"; // first four bytes of every PNG

const mapKeyOf = (si) => `${si?.Track || ""}|${si?.TrackConfig || ""}`;

// Tiny stable token so the frontend's <img> URL changes when the track changes
// (busting the browser cache) but stays put between board ticks on one track.
function shortHash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

// GET a URL with a hard timeout; returns text/Buffer or null (never throws).
async function fetchUpstream(url, ms, kind) {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) return null;
    return kind === "buf" ? Buffer.from(await r.arrayBuffer()) : await r.text();
  } catch {
    return null;
  } finally {
    clearTimeout(to);
  }
}

function parseMapIni(text) {
  if (!text) return null;
  const num = (re) => {
    const m = text.match(re);
    return m ? parseFloat(m[1]) : null;
  };
  const width = num(/WIDTH\s*=\s*([\d.]+)/i);
  const height = num(/HEIGHT\s*=\s*([\d.]+)/i);
  const scaleFactor = num(/SCALE_FACTOR\s*=\s*([\d.]+)/i);
  const xOffset = num(/X_OFFSET\s*=\s*(-?[\d.]+)/i);
  const zOffset = num(/Z_OFFSET\s*=\s*(-?[\d.]+)/i);
  const padding = num(/PADDING\s*=\s*(-?[\d.]+)/i);
  if (!width || !height || !scaleFactor) return null;
  return { width, height, scaleFactor, xOffset: xOffset ?? 0, zOffset: zOffset ?? 0, padding: padding ?? 0 };
}

function sessionKeyOf(si, ti) {
  return `${si?.Track || ti?.name || ""}|${si?.CurrentSessionIndex ?? 0}|${si?.Name || ""}`;
}

// The same question for the RESET WATCH, which needs a stricter answer: the
// layout is in it. sessionKeyOf above asks "is this the same session", and the
// layout is no part of that; a new version of a track is exactly a new layout
// name under the same track folder (nabs_baku_2025 on Monday, nabs_baku on
// Wednesday), and that is the case the watch exists for.
function practiceKeyOf(si) {
  return `${si?.Track || ""}|${si?.TrackConfig || ""}|${si?.Name || ""}|${si?.CurrentSessionIndex ?? 0}`;
}

// A session clock that jumped BACK by more than this is a restart in place:
// same track, same name, same index, so nothing else would notice. Generous,
// because the elapsed reading wanders by a second or two between snapshots.
const PRACTICE_RESTART_GAP_MS = 60_000;

// How long the bell stays quiet for one board after it has rung. Swapping a
// track version is not one restart, it is a handful of them over a few
// minutes, and the admin who is doing it does not need to be told three times
// that they did it. The question itself is always there, and the badge on the
// admin tab with it — this is only about how often it taps you on the shoulder.
const RESET_ALERT_QUIET_MS = 2 * 60 * 60 * 1000;

// How many lap stamps one driver's practice session remembers. It is what the
// carried row's lap count is made of, and a week-long session on a busy server
// is the honest upper end of it; past that the count stops rising and the
// times, which are the point, are unaffected.
const PRACTICE_STAMPS_MAX = 2000;

// Canonical compound key, mirroring the frontend's compoundKey: the upstream
// flips between short codes and long names for the SAME rubber ("M" one
// snapshot, "Medium" the next, depending on which field is populated), which
// used to open a ghost stint on every flip — that's the doubled discs on the
// strategy graphic. Unknown compounds fall back to the stripped string.
const TYRE_SHORT = {
  hs: "hypersoft", us: "ultrasoft", ss: "supersoft", sh: "superhard",
  s: "soft", m: "medium", h: "hard", i: "intermediate", in: "intermediate",
  int: "intermediate", inter: "intermediate", w: "wet", wet: "wet",
};
export function tyreKey(name) {
  const n = String(name || "").toLowerCase().replace(/[^a-z]/g, "");
  if (!n) return "";
  if (TYRE_SHORT[n]) return TYRE_SHORT[n];
  if (n.includes("inter")) return "intermediate";
  if (n.includes("wet")) return "wet";
  if (n.includes("hyper")) return "hypersoft";
  if (n.includes("ultra")) return "ultrasoft";
  if (n.includes("super") && n.includes("soft")) return "supersoft";
  if (n.includes("super") && n.includes("hard")) return "superhard";
  if (n.includes("soft")) return "soft";
  if (n.includes("medium")) return "medium";
  if (n.includes("hard")) return "hard";
  return n;
}

function sessionTypeName(t) {
  return { 0: "Booking", 1: "Practice", 2: "Qualifying", 3: "Race" }[t] || "Session";
}

// ---------------------------------------------------------------------------
// The safety car.
//
// The league runs it as an ordinary entry on the server, which is why it has
// always shown up on this board as just another driver — and, while it is out,
// as the car at the front of the field. Anything that names a race leader has
// to know the difference.
//
// Two questions are asked, because neither is enough on its own.
//
// The SKIN is what the result importer has always gone by (see
// services/telemetryExtractor.js), and the league has renamed it every season
// or so: "!NABS_Safety_Car", "NABS_Racing_Safety_Car", "NABS Safetycar", and in
// season 8 simply "sc". Hence a pattern rather than a list — and hence not the
// skin alone, because season 7 rounds 1-7 ran the pace car under ordinary Kunos
// skin names ("0_AMG", "kunos_zp_121") that say nothing at all.
//
// The MODEL closes that gap. These four cars were checked against every one of
// the 47 events in results-archive: they account for all 112 pace-car and
// broadcast-car entries and not one of the 1673 racing entries, across grids
// that ran formula_2010, rss_formula_2013, rss_formula_hybrid_v12-r and the
// twelve cim_2007_* cars. No overlap in either direction.
//
// NOT by "which model is the odd one out", which is the tempting general rule
// and is wrong here: season 7 is a multi-make grid of twelve 2007 cars with two
// to four drivers in each, and a minority rule flags sixteen real drivers as
// pace cars. Measured, not assumed.
//
// NOT by driver name either, though the importer keeps such a list. It is
// explicitly only a suspicion there, for a good reason: the people who drive
// the pace car also race, and treating a name as proof once threw away a real
// driver's telemetry.
//
// MAINTENANCE: a new pace car needs its model added here (or a skin the pattern
// catches), or the live page will show it leading the race. See README.
const SAFETY_CAR_MODELS = new Set([
  "lotus_exige_240", // seasons 5-6
  "mercedes_sls", // season 5
  "mercedes_sls_gt3", // season 7 — also the broadcast car, equally not racing
  "drf_audi_rs5_dtm_2019", // season 8
]);
function looksLikeSafetyCar(carSkin, carModel) {
  const skin = String(carSkin || "").trim();
  return (
    /safety/i.test(skin) ||
    /^sc$/i.test(skin) ||
    SAFETY_CAR_MODELS.has(String(carModel || "").trim().toLowerCase())
  );
}

// The upstream hands split collections out in two different shapes: a car's
// BestLapSplits/BestSplits is an object keyed "0"/"1"/"2", while the session's
// top-level BestSplits is an ARRAY in the order the records happened to be
// written — [S3, S1, S2] is a perfectly normal payload. Positional indexing was
// therefore comparing sector 1 against sector 3, which is why no sector on the
// board ever went purple. Key everything off the record's own SplitIndex, and
// fall back to the position only when a record doesn't carry one.
function splitsByIndex(splits) {
  const out = [null, null, null];
  if (!splits) return out;
  const records = Array.isArray(splits)
    ? splits
    : [0, 1, 2].map((i) => splits[i] ?? splits[String(i)]);
  records.forEach((sp, pos) => {
    if (!sp) return;
    const i = typeof sp.SplitIndex === "number" ? sp.SplitIndex : pos;
    if (i >= 0 && i < 3) out[i] = sp;
  });
  return out;
}

// Pull the three best-lap sector boxes (with colour flags) off a car record.
function sectorsOf(splitObj) {
  const arranged = splitsByIndex(splitObj);
  return [0, 1, 2].map((i) => {
    const sp = arranged[i];
    if (!sp) return null;
    return {
      ms: nsToMs(sp.SplitTime),
      best: !!sp.IsBest, // overall fastest sector in the session (purple)
      driversBest: !!sp.IsDriversBest, // driver's own best sector (green)
      cuts: sp.Cuts || 0,
    };
  });
}

// "Potential" = sum of a driver's three best sectors (the ideal lap).
function potentialOf(bestSplits) {
  if (!bestSplits) return null;
  const arr = splitsByIndex(bestSplits);
  if (!arr.every((x) => x && x.SplitTime > 0)) return null;
  return Math.round(arr.reduce((a, x) => a + x.SplitTime, 0) / 1e6);
}

// ---------------------------------------------------------------------------
// One relay per race server: upstream socket, snapshot state, track map cache
// and tyre-stint history all live in this closure — nothing is shared between
// servers, so two series following two servers never bleed into each other.
// ---------------------------------------------------------------------------
function createRelay(server) {
  const tag = `[live:${server.key}]`;
  const CONTENT_BASE = server.origin.replace(/\/+$/, "") + "/content/tracks";

  let upstream = null;
  let reconnectTimer = null;
  let reconnectDelay = 1000;
  let heartbeatTimer = null;
  // Last proof the race server is still there: a message OR a pong. Distinct
  // from lastMessageAt below, which is about whether the DATA is fresh; this one
  // is about whether the connection is real (see the heartbeat).
  let lastAliveAt = 0;
  // Whether the socket in `upstream` has carried telemetry yet: what arms the
  // stall watch (UPSTREAM_STALL_MS). Reset on every new socket.
  let telemetryOnSocket = false;
  let stallTimer = null;
  // Pauses in the upstream flow over a second, while cars were streaming, since
  // the last summary in the log. Nothing but a log line: it is how a race
  // night's connection can be judged afterwards from the Railway logs.
  const upstreamGaps = { count: 0, longestMs: 0, since: Date.now() };

  let status = null; // latest EventType 200 Message (full snapshot)
  // ---- The reset watch ------------------------------------------------------
  // The practice session on air, and when each driver crossed the line in it.
  // The server keeps one session and forgets it on a reset; this is what lets
  // the ended one be offered back to an admin (lib/liveResetKeep.js). Stamps
  // rather than a count, because that is what a carried lap is filed with, and
  // a Set because the same lap repeats in every snapshot until the next one.
  let practiceKey = null;
  let practiceElapsed = 0;
  // When the bell last rang for this board. In memory on purpose: a deploy
  // clearing it costs at most one extra notification, and the question itself
  // carries the same fact across a restart (liveResetKeep's notifiedAt).
  let lastResetAlertAt = 0;
  const practiceStampsByGuid = new Map(); // guid -> Set(seconds since epoch)
  // Each driver's fastest clean lap of the practice session, as we saw them
  // cross the line. What the board shows when the server's own best of theirs
  // is a lap an admin removed (lib/sessionCleanLaps.js, applyRemovedLaps).
  const cleanLaps = createCleanLapWatch(server.key);
  // The last lap of each driver handed to the training-points tally. Kept for
  // the life of the relay, not per session: lap stamps only ever go forwards.
  const tokenLapAtByGuid = new Map(); // guid -> seconds since epoch
  // And their lap COUNT as the server last reported it, which is what makes
  // the tally survive a gap. The upstream socket drops for entirely ordinary
  // reasons and comes back seconds or minutes later; counting the difference
  // means the laps driven in between are still counted, where counting "one
  // lap per sighting" would have thrown away everything but the last of them.
  const tokenLapsByGuid = new Map(); // guid -> NumLaps as last counted
  const liveByCar = new Map(); // CarID -> latest EventType 53 telemetry
  // CarID -> guid, rebuilt from every snapshot: ET53 only carries the CarID,
  // but the follow fast-lane (relayFollowedTelemetry) speaks public driver ids.
  const carIdToGuid = new Map();
  // guid -> last known race position, so a driver who leaves the server right
  // after the flag keeps their slot on the board instead of vanishing to the
  // bottom. Cleared with the stint history on a session change.
  const lastRacePosByGuid = new Map();
  let lastMessageAt = 0;
  // The session key a silent race/qualifying was declared over for (see
  // getBoard), so the verdict is reached once per session and a resumed feed
  // for a NEW session is never mistaken for the old one coming back.
  let endedBySilenceKey = null;
  // When the last FULL snapshot landed. `lastMessageAt` counts telemetry too,
  // and an in-game report has to know whether the session state it is about to
  // stamp itself with is a live reading or the last thing a dead socket left
  // behind. See raceSecond().
  let lastSnapshotAt = 0;

  // ---- Track map assets -----------------------------------------------------
  // The server manager publicly serves each track's overhead map (the very PNG
  // its own live map draws on) plus a calibration ini. We proxy the PNG through
  // our own origin and hand the frontend the calibration, so cars can be placed
  // at their REAL world positions (from ET53's Pos). Fetched once per track and
  // cached in memory; failures just leave map=null (stylised-outline fallback).
  let trackMap = null; // { key, calib, png } | null
  let trackMapKey = null; // the "Track|TrackConfig" we last (started to) fetch for

  async function loadTrackMap(track, config) {
    const key = `${track}|${config}`;
    const enc = encodeURIComponent;
    const cfgBase = config ? `${CONTENT_BASE}/${enc(track)}/${enc(config)}` : `${CONTENT_BASE}/${enc(track)}`;
    const noCfgBase = `${CONTENT_BASE}/${enc(track)}`;
    const iniUrls = [`${cfgBase}/data/map.ini`, `${cfgBase}/map.ini`, `${noCfgBase}/data/map.ini`, `${noCfgBase}/map.ini`];
    const pngUrls = [`${cfgBase}/map.png`, `${cfgBase}/data/map.png`, `${noCfgBase}/map.png`];

    let calib = null;
    for (const u of iniUrls) {
      calib = parseMapIni(await fetchUpstream(u, 6000, "text"));
      if (calib) break;
    }
    let png = null;
    for (const u of pngUrls) {
      const buf = await fetchUpstream(u, 8000, "buf");
      if (buf && buf.length > 1000 && buf.slice(0, 4).toString("hex") === PNG_SIG) {
        png = buf;
        break;
      }
    }

    // A usable map needs both the image and its calibration. Without them the
    // board falls back to the outline — but not for good: the fetch is tried
    // again later (see mapRetryAt below). It used to be marked "no real map"
    // once and never asked again, and one slow answer from the server manager
    // in the seconds after a deploy left the whole evening on the outline,
    // with the real map one process restart away. (Most, 2026-09-04.)
    if (png && calib && trackMapKey === key) {
      trackMap = { key, calib: { ...calib, ver: shortHash(`${server.key}|${key}`) }, png };
      mapAttempts = 0;
      console.log(`${tag} track map ready: ${key} (${calib.width}x${calib.height})`);
    } else if (trackMapKey === key) {
      trackMap = { key, calib: null, png: null };
      scheduleMapRetry(key);
    }
  }

  // Failed fetches back off: half a minute, then a minute, two, four, and
  // every ten minutes from there for as long as the track is loaded. A map
  // that genuinely does not exist costs a request every ten minutes; a map
  // that was merely slow once is back within the minute.
  let mapAttempts = 0;
  let mapRetryAt = 0;
  function scheduleMapRetry(key) {
    mapAttempts += 1;
    const wait = Math.min(10 * 60 * 1000, 30 * 1000 * 2 ** (mapAttempts - 1));
    mapRetryAt = Date.now() + wait;
    console.log(`${tag} no real track map for ${key} yet (outline for now, retry in ${Math.round(wait / 1000)}s)`);
  }

  // Kick off a (re)fetch when the session's track changes, or when an earlier
  // attempt for this track failed and its retry is due. Fire-and-forget: the
  // board reports map=null until it resolves, then picks it up on the next tick.
  function ensureTrackMap(si) {
    if (!si?.Track) return;
    const key = mapKeyOf(si);
    if (key === trackMapKey) {
      // Loaded, loading, or failed-and-waiting. Only the last one gets a
      // second go, and only when it is due.
      const failed = trackMap && trackMap.key === key && !trackMap.png;
      if (!failed || Date.now() < mapRetryAt) return;
      trackMap = null; // loading again
    } else {
      trackMapKey = key;
      trackMap = null; // drop the previous track's map while the new one loads
      mapAttempts = 0;
      mapRetryAt = 0;
    }
    loadTrackMap(si.Track, si.TrackConfig || "").catch((e) => {
      if (trackMapKey === key) {
        trackMap = { key, calib: null, png: null };
        scheduleMapRetry(key);
      }
      console.log(`${tag} track map fetch error:`, e?.message || e);
    });
  }

  // Calibration to ship on the board, only when it matches the live session's
  // track. The snapshot's own TrackMapData is authoritative when present — it
  // is exactly what the server manager's live map projects with — so it
  // overrides the parsed ini values; the ini stays as the fallback for older
  // managers that don't send it.
  function currentMapCalib(si, tmd) {
    const base = trackMap && trackMap.key === mapKeyOf(si) ? trackMap.calib : null;
    if (!base) return null; // no cached PNG -> no real map, whatever the snapshot says
    if (tmd && Number(tmd.scale_factor) > 0) {
      return {
        ...base,
        width: Number(tmd.width) > 0 ? Number(tmd.width) : base.width,
        height: Number(tmd.height) > 0 ? Number(tmd.height) : base.height,
        scaleFactor: Number(tmd.scale_factor),
        xOffset: Number.isFinite(Number(tmd.offset_x)) ? Number(tmd.offset_x) : base.xOffset,
        zOffset: Number.isFinite(Number(tmd.offset_y)) ? Number(tmd.offset_y) : base.zOffset,
        padding: Number.isFinite(Number(tmd.padding)) ? Number(tmd.padding) : base.padding ?? 0,
      };
    }
    return base;
  }

  // How far a position is from the tarmac painted on the map, in metres, for
  // the off-track estimate. The mask is built once per track and calibration.
  let maskCache = { sig: null, fn: null };
  function offRoadMetres(pos) {
    if (!pos || !trackMap?.png) return null;
    const calib = currentMapCalib(status?.SessionInfo || {}, status?.TrackMapData);
    if (!calib) return null;
    const sig = `${trackMap.key}|${calib.scaleFactor}|${calib.xOffset}|${calib.zOffset}|${calib.padding}`;
    if (maskCache.sig !== sig) {
      try {
        maskCache = { sig, fn: buildTrackMask(trackMap.png, calib) };
      } catch (e) {
        maskCache = { sig, fn: null };
        console.warn(`${tag} no off-track mask for ${trackMap.key}: ${e.message}`);
      }
    }
    return maskCache.fn ? maskCache.fn(pos.X, pos.Z) : null;
  }

  // ---- Tyre stint history ---------------------------------------------------
  // The board's per-lap `tyre` is the BEST-LAP tyre, not the one currently
  // fitted, so the strategy view can't be built from a single frame. We
  // accumulate a per-driver stint list in memory across the session instead: a
  // new stint opens on a pit stop (NumPits rises) or a compound change, and the
  // current stint's lap span grows as the driver completes laps. Everything is
  // reverse-engineered from the upstream snapshot, so every field is
  // null-checked. Reset whenever the session changes.
  const stintsByGuid = new Map(); // guid -> { stints:[{tyre,fromLap,toLap}], lastPits }
  let stintSessionKey = null;
  // Ceiling on one driver's history, oldest dropped first. A genuine entry costs
  // a pit stop or a real compound change, so no session anyone watches can come
  // near this — the longest race the league has ever run is a fraction of it, and
  // outside a race the list is wiped on every return to the pits. It is the
  // dishonest case this is for: a compound name the tyreKey mapping doesn't
  // recognise can read differently from one snapshot to the next, and that opens
  // a stint every time, forever, on a server that sits in an open practice
  // session all week. Deliberately generous rather than the tightest fit: the
  // strategy view sizes its axis off the SUM of a driver's stint laps, so a
  // truncated history would be visibly wrong, and that must never happen to a
  // real one.
  const MAX_STINTS = 128;

  // Every driver seen in the CURRENT race, raw upstream record and all. The
  // upstream forgets a car some time after it disconnects; on race night that
  // meant finishers dropped off the live board one by one as they left the
  // server, and the classification crumbled while people were still looking at
  // it. This map keeps each leaver's last known record so the board can keep
  // showing them (with their held racePosition) until the session changes.
  // Updated on every ET200 snapshot — deliberately NOT in getBoard, which only
  // runs while somebody is watching. Cleared with the stints above.
  const raceRosterByGuid = new Map();

  // Each driver's recent line crossings: which lap, and the upstream's own
  // timestamp for it.
  //
  // This is what a race gap is measured with. Two cars' crossings of the SAME
  // lap differ by exactly the gap between them, both stamped by the same clock
  // on the race server — nothing here has to be extrapolated. The obvious
  // alternative, comparing distance covered, needs the lap counter and the
  // spline to agree, and they arrive at very different rates: the spline wraps
  // to zero on the line while the lap counter waits for the next snapshot, so
  // every car would read almost a full lap behind for that window.
  //
  // Six crossings each is plenty: further back than that and the board says
  // how many laps down, not how many seconds. Cleared with the stints.
  const crossingsByGuid = new Map(); // guid -> [{ lap, at }], oldest first
  // Each driver's live delta to their own best lap, measured from the
  // telemetry (services/liveDelta.js). Cleared with the stints.
  const deltaTracker = createDeltaTracker();
  // Race gaps at 500 timing loops round the lap (services/liveGaps.js), so a
  // gap moves as the cars do instead of once a lap at the line. Cleared with
  // the stints.
  const gapTracker = createGapTracker();
  // The position fast-lane (see POSITIONS_MS): every car that has sent
  // telemetry since the last positions frame, with EVERY reading since then and
  // when each came in. Emptied by every frame that is built. All of them, not
  // only the newest: when the connection to the race server stalls, the
  // readings it held back arrive together once it recovers, and keeping only
  // the last one made every car jump seconds ahead on the map.
  // `cut` marks a car whose oldest readings were dropped (POSITIONS_KEPT).
  const movedByGuid = new Map(); // guid -> { list: [{ live, at }], oldest first, cut }
  // When the newest reading of each car sent to the map was taken, on this
  // server's clock: where the next frame's readings are spaced out from (see
  // takePositions).
  const sentAtByGuid = new Map();
  const CROSSINGS_KEPT = 6;

  // IsInPits, cleaned up. See pitFlag.js for why the raw flag cannot be shown
  // as it arrives; the short version is that it goes true on cars doing 250
  // km/h through the last corners at Most.
  const pitFilter = createPitFilter();

  // What a stop costs here, learned from this race's own stops (lib/pitLoss.js)
  // for the live map's pit window. Cleared with the crossings it reads.
  const pitLoss = createPitLossLearner();

  // Who is on an OUT LAP, and the state needed to know when it ends.
  //
  //   lap     the lap counter when they left the pit lane
  //   spline  where they were on the lap at that moment
  //
  // The lap ends at the line, and there are two ways to see that. The lap
  // counter is the certain one but only lands with the next ~30s snapshot; the
  // spline wrapping from the end of the lap back to the start comes off the
  // telemetry immediately. Either clears it, so the badge goes out when the
  // driver actually starts a timed lap rather than half a minute later.
  const outLapByGuid = new Map(); // guid -> { lap, spline }
  const lastSplineByGuid = new Map();

  // When a car in the pit lane came to a STOP, as opposed to when it entered
  // the lane. Two different numbers and both matter in a race: the lane time
  // includes the drive in and out under the limiter, the stop time is the crew.
  // Cleared the moment the car moves again, so a car crawling to its box does
  // not bank the crawl as service time.
  const stoppedSinceByGuid = new Map(); // guid -> epoch ms

  // Below this a car is standing still. Not zero: the telemetry jitters around
  // it, and a hard zero made the clock start and stop while the car sat there.
  const STOPPED_KMH = 3;

  // When the session on air started, in our own clock. Worked out once per
  // session from the snapshot's ElapsedMilliseconds and then left alone, so it
  // does not jitter by a snapshot's worth every tick.
  //
  // It exists for the first lap. Every lap after it can be timed from the
  // driver's last crossing, but on the opening lap nobody has crossed anything
  // — which is why the whole "current lap" column sat empty through the most
  // watched two minutes of the race. In a RACE that lap started at the green
  // light, and this is the green light.
  let sessionStartedAt = null;
  let startedAtKey = null;

  // A finished race's final board, held past the session change (see the ET200
  // handler and RESULT_HOLD_MS).
  let finishedRace = null; // { board, until } | null
  // When the leader took the flag of the race on air (see trackRaceFlag):
  // from then on the board classifies by the line, not by the road. Reset
  // with the session.
  let raceFlagAt = null;

  // Note down that this driver has completed another lap, and when. Called for
  // every driver on every snapshot; a lap already on file is ignored, so the
  // list only ever grows by one at a time.
  function recordCrossing(guid, car) {
    const lap = car?.NumLaps ?? 0;
    const at = car?.LastLapCompletedTime ? Date.parse(car.LastLapCompletedTime) || null : null;
    if (!(lap > 0) || at == null) return;
    let list = crossingsByGuid.get(guid);
    if (!list) crossingsByGuid.set(guid, (list = []));
    const last = list[list.length - 1];
    // A counter going BACKWARDS is a different running of the same session —
    // an admin restarting the race in place keeps the session key identical, so
    // nothing else clears this — or a driver who rejoined. Either way the old
    // crossings belong to a race that no longer exists, and pairing them with
    // the new ones hands out the previous race's gaps as if they were today's.
    // (pitRecorder.js documents the same two causes for the same signal.)
    if (last && lap < last.lap) list.length = 0;
    else if (last && last.lap === lap) return;
    list.push({ lap, at });
    if (list.length > CROSSINGS_KEPT) list.shift();
  }

  // Follow one car in and out of the pit lane and answer "are they on an out
  // lap?". Called once per car per board build, which is also what advances it.
  //
  // Starts when the (filtered) pit flag drops, ends at the line. The line shows
  // up two ways and either will do: the lap counter ticking over, which is
  // certain but waits for the next snapshot, or the spline wrapping round from
  // the end of the lap to the start, which is immediate because it rides on the
  // telemetry. A driver who never left the pit lane at all is not on an out lap
  // and neither is one sitting in the garage.
  function trackOutLap(guid, { inPits, lapCount, spline, onTrack }) {
    const prevSpline = lastSplineByGuid.get(guid);
    if (onTrack) lastSplineByGuid.set(guid, spline);
    else lastSplineByGuid.delete(guid);

    if (!onTrack) {
      outLapByGuid.delete(guid);
      return false;
    }
    if (inPits) {
      // In the pit lane now: whatever they were on is over, and the next exit
      // opens a fresh one.
      outLapByGuid.set(guid, null);
      return false;
    }
    const state = outLapByGuid.get(guid);
    if (state === null) {
      // They were in the pits on the previous build and are out now.
      outLapByGuid.set(guid, { lap: lapCount, spline });
      return true;
    }
    if (!state) return false; // never seen in the pits: a normal lap

    // Across the line, by either signal.
    const wrapped = prevSpline != null && prevSpline > 0.7 && spline < 0.3;
    if (lapCount > state.lap || wrapped) {
      outLapByGuid.delete(guid);
      return false;
    }
    return true;
  }

  // ---- The reset watch ------------------------------------------------------
  //
  // The race server sits in one open practice session for days between race
  // weekends, and a reset of it takes the whole week's times off the board.
  // The relay has been watching that session the entire time, so the moment it
  // ends the times are still right here. They are NOT put back on the board:
  // the league restarts that server to put a fixed version of the track up,
  // and a time set before a track-limits fix can be a time nobody can reach
  // after it. So they are parked and an admin is asked (lib/liveResetKeep.js).

  // Note when this driver last crossed the line. Called for every driver on
  // every snapshot of a practice session; the Set is what makes the repeat
  // sightings of one lap one lap.
  function notePracticeLap(guid, car, ci, si) {
    const at = car?.LastLapCompletedTime ? Date.parse(car.LastLapCompletedTime) || null : null;
    if (!at) return;
    const sec = Math.round(at / 1000);
    let stamps = practiceStampsByGuid.get(guid);
    if (!stamps) practiceStampsByGuid.set(guid, (stamps = new Set()));
    if (stamps.size < PRACTICE_STAMPS_MAX) stamps.add(sec);

    // The same lap, for the training points (lib/practiceTokens.js). Its own
    // "last one seen" rather than the Set above, which has a cap on it: a
    // tally that starts counting the same lap again once the cap is hit would
    // pay somebody for standing in the pits.
    //
    // HOW MANY laps this is worth comes from the server's own counter rather
    // than from "we saw a new lap, so that is one". First sight of a driver
    // counts nothing and only takes their count down — the session on this
    // server is a week old and full of laps from before the site was looking,
    // and those are not this minute's. After that it is the difference, so a
    // gap in the feed costs nothing. A count that went BACKWARDS is the
    // session having started again, which is a new baseline and not a lap.
    //
    // Except after a restart of this process: the count from before it is in
    // the database (TokenLapMark), and if it is the same session the laps
    // driven while the relay was down are counted after all.
    const nowLaps = Number(car?.NumLaps ?? 0) || 0;
    const seenLaps = tokenLapsByGuid.get(guid);
    const mark = {
      server: server.key,
      steamId: guid,
      session: practiceKeyOf(si),
      startedAt: Date.now() - (Number(si?.ElapsedMilliseconds) || 0),
      numLaps: nowLaps,
    };
    const hand = (laps) => {
      if (looksLikeSafetyCar(ci?.CarSkin, ci?.CarModel)) return;
      // Which series this lap counts for is NOT decided here. A server with no
      // series assigned to it is the normal state of the second one, and a lap
      // on it is still a lap; lib/practiceTokens.js works it out from the
      // assignment, the track and the driver.
      noteTrainingLap(prisma, {
        serverKey: server.key,
        scopes: boardScopes(server.key),
        steamId: guid,
        car: ci?.CarModel || "",
        trackKey: trackKeyOf(si?.Track || "", si?.TrackConfig || ""),
        at: sec,
        // Capped, because one wrong number out of the upstream must not be
        // able to pay somebody a season's worth of training in a single tick.
        laps: Math.min(50, Math.max(1, laps)),
      });
    };
    if (seenLaps == null) {
      tokenLapsByGuid.set(guid, nowLaps);
      tokenLapAtByGuid.set(guid, sec);
      readLapMark(prisma, server.key, guid)
        .then((saved) => {
          const missed = lapsSinceMark(saved, mark);
          if (missed > 0) hand(missed);
          return writeLapMark(prisma, mark);
        })
        .catch(() => {});
      return;
    }
    if (nowLaps < seenLaps) {
      tokenLapsByGuid.set(guid, nowLaps);
      tokenLapAtByGuid.set(guid, sec);
      writeLapMark(prisma, mark).catch(() => {});
      return;
    }
    if (sec <= (tokenLapAtByGuid.get(guid) || 0)) return;
    const laps = nowLaps - seenLaps;
    tokenLapsByGuid.set(guid, nowLaps);
    tokenLapAtByGuid.set(guid, sec);
    writeLapMark(prisma, mark).catch(() => {});
    hand(laps);
  }

  // The best lap of every driver in the session on file, in the shape a lap is
  // stored in (lib/liveBestLaps.js). Built from the snapshot's own driver
  // records, so the ids are the real Steam ones rather than the public stand-
  // ins the board speaks in — what is filed has to match what a result file
  // would have filed.
  //
  // The server's BestLap is already a CLEAN lap: it does not count a lap with
  // cuts towards it, which is the same bar lib/practiceJson.js holds a file to.
  function practiceBestLaps() {
    const drivers = {
      ...(status?.DisconnectedDrivers?.Drivers || {}),
      ...(status?.ConnectedDrivers?.Drivers || {}),
    };
    const out = [];
    // A server best an admin removed is not what this session is worth to
    // that driver any more: the fastest clean lap we watched them set since is
    // (lib/sessionCleanLaps.js). Without it the reset would hand over the
    // removed lap, the store would drop it, and their week would be gone.
    const si = status?.SessionInfo || {};
    const blocked = blockedKeysForScopes(
      boardScopes(server.key),
      baseTrackOf(trackKeyOf(si.Track || "", si.TrackConfig || ""))
    );
    for (const [guid, d] of Object.entries(drivers)) {
      const ci = d?.CarInfo || {};
      if (ci.IsSpectator) continue;
      if (looksLikeSafetyCar(ci.CarSkin, ci.CarModel)) continue;
      const car = (d.Cars && ci.CarModel && d.Cars[ci.CarModel]) || null;
      const serverMs = car ? nsToMs(car.BestLap) : null;
      if (serverMs && blocked.has(blockKey(guid, serverMs))) {
        const own = cleanLaps.bestOf(guid);
        if (!own || blocked.has(blockKey(guid, own.lapTimeMs))) continue;
        out.push({
          steamId: guid,
          name: ci.DriverName || "",
          car: ci.CarModel || "",
          lapTimeMs: own.lapTimeMs,
          sectorsMs: own.sectorsMs,
          tyre: ci.Tyres || "",
          bestSectorsMs: own.bestSectorsMs,
          lapStamps: [...(practiceStampsByGuid.get(guid) || [])],
          lastLapMs: nsToMs(car.LastLap),
          lastAt: car.LastLapCompletedTime ? Math.round((Date.parse(car.LastLapCompletedTime) || 0) / 1000) : 0,
          recordedAt: null,
        });
        continue;
      }
      const lapTimeMs = serverMs;
      if (!lapTimeMs) continue;
      const splits = sectorsOf(car.BestLapSplits).map((sp) => sp?.ms ?? null);
      const lastAt = car.LastLapCompletedTime ? Date.parse(car.LastLapCompletedTime) || 0 : 0;
      out.push({
        steamId: guid,
        name: ci.DriverName || "",
        car: ci.CarModel || "",
        lapTimeMs,
        // Three splits that add up to the lap, or none at all. The store
        // checks the sum again; a partial set is a lap the upstream never
        // finished telling us about.
        sectorsMs: splits.every((ms) => ms > 0) ? splits : null,
        tyre: car.TyreBestLap || ci.Tyres || "",
        bestSectorsMs: sectorsOf(car.BestSplits).map((sp) => sp?.ms ?? null),
        lapStamps: [...(practiceStampsByGuid.get(guid) || [])],
        lastLapMs: nsToMs(car.LastLap),
        lastAt: lastAt ? Math.round(lastAt / 1000) : 0,
        // When the lap itself was set is something neither the snapshot nor a
        // result file says, and a stand-in date would be a made-up fact.
        recordedAt: null,
      });
    }
    return out;
  }

  // The session on file has ended. Park what it held, with the track it was on
  // and the one the server came back on, so the question can say whether the
  // track changed.
  function parkPracticeLaps(nextSi) {
    const si = status?.SessionInfo || {};
    const laps = practiceBestLaps();
    practiceStampsByGuid.clear();
    cleanLaps.clear();
    if (!laps.length) return;
    const side = (info) => ({
      track: info?.Track || "",
      layout: info?.TrackConfig || "",
      trackKey: trackKeyOf(info?.Track || "", info?.TrackConfig || ""),
      sessionName: info?.Name || "",
      sessionType: info?.Type ?? 0,
    });
    try {
      const parked = parkLaps({
        serverKey: server.key,
        scopes: boardScopes(server.key),
        before: side(si),
        after: side(nextSi),
        laps,
      });
      // Carry it to whoever can answer. Nobody keeps the admin area open, and
      // this is the one alert that fires from the server rather than from
      // something a person just did.
      //
      // ONCE, though. An admin putting a new version of a track up restarts
      // the server several times in a row, and the first night this ran live
      // it rang three times in a quarter of an hour for what was one piece of
      // work. So: not while a question for this board is still waiting
      // unanswered (parkLaps hands the flag on to the replacement), and not
      // again within the quiet window either way.
      //
      // Not on a race weekend either: the server cycling practice ->
      // qualifying is this same signal, and a bell going off mid-qualifying
      // about times nothing is wrong with is noise on the one evening
      // everybody is busy. The badge in the admin still carries it.
      const quiet = parked?.notifiedAt || Date.now() - lastResetAlertAt < RESET_ALERT_QUIET_MS;
      if (parked && !quiet && (nextSi?.Type ?? 1) <= 1) {
        lastResetAlertAt = Date.now();
        markNotified(parked.id);
        notifyAdminsServerReset(prisma, {
          id: parked.id,
          drivers: parked.laps.length,
          before: parked.before,
          after: parked.after,
          trackChanged: parked.trackChanged,
          // Which board this was, so the alert can say so and land the admin
          // on the right series' card.
          scopes: parked.scopes,
        }).catch(() => {});
      }
    } catch (e) {
      // A board that cannot park its times is still a working board.
      console.warn("[live] reset times not parked:", e?.message || e);
    }
  }

  function accumulateStints(msg) {
    if (!msg) return;
    const si = msg.SessionInfo || {};
    const key = sessionKeyOf(si, msg.TrackInfo || {});
    if (key !== stintSessionKey) {
      raceFlagAt = null;
      stintsByGuid.clear();
      lastRacePosByGuid.clear();
      raceRosterByGuid.clear();
      crossingsByGuid.clear();
      deltaTracker.clear();
      gapTracker.clear();
      pitLoss.clear();
      pitFilter.clear();
      outLapByGuid.clear();
      lastSplineByGuid.clear();
      stoppedSinceByGuid.clear();
      stintSessionKey = key;
    }
    // In Practice/Qualifying a driver teleports back to the pits to end a run and
    // start fresh; in a Race a pit stop just opens the next stint. So resets only
    // apply outside a race (Type 3 = Race).
    const isRace = si.Type === 3;
    const connected = msg.ConnectedDrivers?.Drivers || {};
    for (const [guid, d] of Object.entries(connected)) {
      const ci = d.CarInfo || {};
      if (ci.IsSpectator) continue;
      const car = (d.Cars && ci.CarModel && d.Cars[ci.CarModel]) || null;
      recordCrossing(guid, car);
      if (si.Type === 1) {
        cleanLaps.note(guid, car);
        notePracticeLap(guid, car, ci, si);
      }
      const lap = Math.max(1, car?.NumLaps ?? d.TotalNumLaps ?? 1);
      const tyre = ci.Tyres || car?.TyreBestLap || "";
      const pits = d.NumPits ?? car?.NumPits ?? 0;
      const inPits = !!(d.IsInPits ?? false);
      let st = stintsByGuid.get(guid);
      if (!st) {
        // First sight: seed the pit-edge tracker from the current state so a driver
        // already sitting in the pits at session start isn't treated as a "return"
        // (no spurious reset, and no stint opened until they actually head out).
        st = { stints: [], lastPits: pits, lastInPits: inPits };
        stintsByGuid.set(guid, st);
      }
      // Practice/Quali return to the pits: wipe this driver's history once, on the
      // transition onto pit road, so their next run's stints start from zero. The
      // lap counter doesn't reset upstream, but stints are laps-delta based, so the
      // next stint simply re-anchors from wherever the lap count is now.
      if (!isRace && inPits && !st.lastInPits) {
        st.stints = [];
        st.lastPits = pits; // re-anchor: the return itself isn't a fresh pit stop
      }
      st.lastInPits = inPits;

      const cur = st.stints[st.stints.length - 1];
      const pitted = pits > st.lastPits;
      const tyreChanged = cur && tyre && cur.tyre && cur.tyre !== "?" && tyreKey(tyre) !== tyreKey(cur.tyre);
      if (inPits && !cur) {
        // Sitting in the pits with no active stint: keep the row empty until the
        // driver rejoins the track (covers both a fresh session and a post-reset).
      } else if (!cur) {
        st.stints.push({ tyre: tyre || "?", fromLap: lap, toLap: lap });
        if (st.stints.length > MAX_STINTS) st.stints.shift();
      } else if (
        tyreChanged &&
        !pitted &&
        // The compound READING settling, not the compound changing. Two shapes,
        // both born from the ~30s snapshot cadence and both seen as ghost discs
        // on race night (2026-08-21):
        //   - a stint so young the driver hasn't completed a lap on it — the
        //     upstream named the OLD compound when the stint opened (a fresh
        //     stop's new tyre lands a snapshot late);
        //   - the FIRST stint of a session while the field is still on its
        //     opening laps — the first snapshot carries the compound left over
        //     from qualifying, and splitting on the correction painted a
        //     one-lap stint of rubber that was never raced.
        // A car cannot change compound without pitting, so with the pit counter
        // still flat this is a correction: relabel the stint, don't split it.
        ((lap === cur.fromLap && cur.toLap === cur.fromLap) ||
          (st.stints.length === 1 && !cur.pitted && cur.fromLap === 1 && lap <= 2))
      ) {
        cur.tyre = tyre;
        if (lap > cur.toLap) cur.toLap = lap;
      } else if (pitted && !tyreChanged && cur.tc && lap - cur.fromLap <= 1) {
        // The server's pit counter catching up with a compound change that
        // already opened this stint (the counter lags the snapshot; the
        // recorder documents the same). One stop, not two: promote the guess
        // to a counted fact instead of opening a doubled same-compound stint.
        cur.pitted = true;
        cur.tc = false;
        if (lap > cur.toLap) cur.toLap = lap;
      } else if (pitted || tyreChanged) {
        cur.toLap = lap;
        // Remember WHY the stint broke. The server's own pit counter rising is
        // a fact; a compound that merely looks different is a guess, and the
        // repair pass in stintsFor is allowed to undo the guess but not the
        // fact (see the note there). `tc` marks the guess so a counter rising
        // one snapshot later can claim this stint instead of opening another.
        st.stints.push({ tyre: tyre || cur.tyre, fromLap: lap, toLap: lap, pitted, tc: tyreChanged && !pitted });
        if (st.stints.length > MAX_STINTS) st.stints.shift();
      } else {
        if (lap > cur.toLap) cur.toLap = lap;
        if ((!cur.tyre || cur.tyre === "?") && tyre) cur.tyre = tyre;
      }
      st.lastPits = pits;
    }

    // Race roster upkeep: remember everyone's latest record, connected drivers
    // winning over their stored (disconnected) counterpart.
    if (isRace) {
      for (const [guid, d] of Object.entries(msg.DisconnectedDrivers?.Drivers || {})) {
        if (!d.CarInfo?.IsSpectator && !connected[guid]) raceRosterByGuid.set(guid, d);
      }
      for (const [guid, d] of Object.entries(connected)) {
        if (!d.CarInfo?.IsSpectator) raceRosterByGuid.set(guid, d);
      }
    }
  }

  // The stint list a board entry ships: [{ tyre, laps }] plus the live compound.
  function stintsFor(guid) {
    const st = stintsByGuid.get(guid);
    if (!st) return [];
    const out = [];
    for (const s of st.stints) {
      const prev = out[out.length - 1];
      // Repair pass for histories accumulated before the tyreKey fix (and any
      // remaining flip artefact): a same-compound stint that opens on the very
      // lap the previous one ended is a ghost split, not a real stop — merge.
      //
      // Unless the pit counter is what opened it. A driver can and does stop
      // for the same compound again — 13bot went hard-to-hard on lap ten at
      // Hockenheim — and this pass used to swallow exactly those, so the live
      // chart showed a one-stop race the result import then contradicted with
      // three. A stop the SERVER counted is not an artefact of anything.
      if (prev && !s.pitted && tyreKey(prev._tyre) === tyreKey(s.tyre) && s.fromLap <= prev._toLap) {
        prev._toLap = Math.max(prev._toLap, s.toLap);
        continue;
      }
      out.push({ tyre: s.tyre, _tyre: s.tyre, _fromLap: s.fromLap, _toLap: s.toLap });
    }
    return out.map((s) => ({ tyre: s.tyre, laps: Math.max(1, (s._toLap - s._fromLap) + 1) }));
  }

  function upstreamOpen() {
    return upstream && upstream.readyState === WebSocket.OPEN;
  }

  // One full ET200 snapshot, from the wire (or a test). Order matters here:
  // the freeze check has to run BEFORE the new snapshot replaces `status` and
  // before accumulateStints clears the per-session maps, or the result would
  // be built from the wiped state it is supposed to preserve.
  function ingestSnapshot(next) {
    // Data arriving is proof of life and of freshness, whichever way it came
    // in (the wire, or a test feeding snapshots straight in).
    lastMessageAt = Date.now();
    // Session change away from a RACE: freeze the final classification so the
    // result stays on the board for RESULT_HOLD_MS (see getBoard).
    const oldSi = status?.SessionInfo;
    if (
      oldSi?.Type === 3 &&
      sessionKeyOf(next?.SessionInfo || {}, next?.TrackInfo || {}) !==
        sessionKeyOf(oldSi || {}, status?.TrackInfo || {})
    ) {
      const board = buildBoard();
      if (board.ok && board.session) {
        // Frozen means over: the clock must not keep counting down.
        board.session = { ...board.session, remainingMs: 0, finished: true };
        finishedRace = { board, until: Date.now() + RESULT_HOLD_MS, key: sessionKeyOf(oldSi || {}, status?.TrackInfo || {}) };
      }
    }
    // Session change away from a PRACTICE session: the week's times are about
    // to leave the board with it, so they are parked for an admin to keep or
    // drop (lib/liveResetKeep.js). Like the freeze above, this HAS to run
    // before `status` is replaced — the times are in the old snapshot.
    if (oldSi?.Type === 1) {
      const nextSi = next?.SessionInfo || {};
      const was = practiceKeyOf(oldSi);
      const now = practiceKeyOf(nextSi);
      // A restart in place keeps the track, the name and the index, so the
      // clock is the other half of the signal: a session that was hours in and
      // is suddenly at zero is a new running of it.
      const elapsed = Number(nextSi.ElapsedMilliseconds) || 0;
      const restarted =
        now === was &&
        practiceElapsed > PRACTICE_RESTART_GAP_MS &&
        elapsed < practiceElapsed - PRACTICE_RESTART_GAP_MS;
      if (now !== was || restarted) parkPracticeLaps(nextSi);
    }
    // A track that reports two splits, the second a running total, becomes
    // three sectors here, before anything reads them (lib/cumulativeSplits.js).
    status = repairCumulativeSplits(next);
    lastSnapshotAt = Date.now();
    // Keep the per-car telemetry across snapshots — clearing it here blanked
    // every map dot for a beat (pos gone until each car's next ET53). Only
    // drop cars that actually left the server.
    {
      const alive = new Set();
      carIdToGuid.clear();
      for (const [guid, d] of Object.entries(status?.ConnectedDrivers?.Drivers || {})) {
        if (typeof d?.CarInfo?.CarID === "number") {
          alive.add(d.CarInfo.CarID);
          carIdToGuid.set(d.CarInfo.CarID, guid);
        }
      }
      for (const id of [...liveByCar.keys()]) {
        if (!alive.has(id)) liveByCar.delete(id);
      }
    }
    {
      const si = status?.SessionInfo || {};
      const key = sessionKeyOf(si, status?.TrackInfo || {});
      const elapsed = Number(si.ElapsedMilliseconds) || 0;
      if (key !== startedAtKey) {
        startedAtKey = key;
        sessionStartedAt = null;
      }
      // Only with a real elapsed reading: without one the anchor would be "now"
      // and the opening lap would appear to start whenever we happened to look.
      // Kept trying until one arrives, because the FIRST snapshot of a session
      // reports zero elapsed — anchoring only on the session change would have
      // meant never anchoring at all.
      if (sessionStartedAt == null && elapsed > 0) sessionStartedAt = Date.now() - elapsed;
      liveIncidents.onSession(server.key, {
        sessionKey: key,
        sessionType: si.Type ?? null,
        startedAt: sessionStartedAt,
        drivers: status?.ConnectedDrivers?.Drivers,
      });
    }
    {
      // The reset watch's own bookkeeping: which practice session is on air and
      // how far into it we last saw it. A different one means the stamps
      // belong to a session that is over (parked or not, they are not this
      // one's), and anything that is not a practice session watches nothing.
      const si = status?.SessionInfo || {};
      const key = si.Type === 1 ? practiceKeyOf(si) : null;
      if (key !== practiceKey) {
        practiceStampsByGuid.clear();
        practiceKey = key;
      }
      practiceElapsed = key ? Number(si.ElapsedMilliseconds) || 0 : 0;
      cleanLaps.session(key, practiceElapsed > 0 ? Date.now() - practiceElapsed : null);
    }
    accumulateStints(status); // grow the per-driver tyre-stint history
    // Write pit-lane facts to disk while they exist — the stored result JSON
    // carries none, so what this misses tonight is unknowable tomorrow.
    pitRecorder.onSnapshot(server.key, status, sessionKeyOf(status?.SessionInfo || {}, status?.TrackInfo || {}));
    trackRaceFlag();
    // (Re)load the real map on a track change. This line belongs to EVERY
    // snapshot: it once slipped to the end of a helper below, behind its
    // early returns, and the map was only ever asked for after a finished
    // race — which is how the outline stood in for it all evening on
    // 2026-09-04. The test "a snapshot asks for its track's map" guards it.
    ensureTrackMap(status?.SessionInfo || {});
  }

  // Has the leader taken the flag of the race on air? The flag is the leader
  // completing the distance, or the clock running out of a timed race. From
  // that moment buildBoard classifies by the line (laps, then each car's
  // last-lap time) instead of by where the cars are on the road — the
  // running order keeps moving through the cool-down lap and re-issues the
  // slots of drivers who log off, and it had the third-placed car fourth on
  // the frozen result of Most, 2026-09-04.
  function trackRaceFlag() {
    const si = status?.SessionInfo || {};
    if (si.Type !== 3 || raceFlagAt != null) return;
    const lapRace = si.Laps > 0;
    const timedRace = !lapRace && si.Time > 0;
    if (!lapRace && !timedRace) return;
    const board = buildBoard();
    if (!board.ok || !board.session) return;
    const leader = board.entries.find((e) => !e.isSafetyCar);
    if (!leader) return;
    const flagged = lapRace
      ? (leader.lapCount || 0) >= si.Laps
      : board.session.remainingMs === 0 && (leader.lapCount || 0) > 0;
    if (flagged) raceFlagAt = Date.now();
  }

  function connectUpstream() {
    // perMessageDeflate OFF, explicitly. The ws client OFFERS compression by
    // default; if the server manager accepts, every telemetry message runs
    // through native zlib contexts — memory that lives outside the JS heap,
    // is known (ws docs say so themselves) to fragment under high message
    // rates, and never shows up in a heap snapshot. A race evening is exactly
    // that: hours of high-frequency ET53 messages. The payloads are small
    // JSON — compression buys nothing here worth that risk.
    upstream = new WebSocket(server.ws, {
      headers: { Origin: server.origin },
      perMessageDeflate: false,
      // Without this a handshake that never completes leaves the socket in
      // CONNECTING forever: no heartbeat runs until "open", so nothing would
      // ever notice. On timeout ws emits error + close, and close reconnects.
      handshakeTimeout: 15000,
    });

    telemetryOnSocket = false;
    upstream.on("open", () => {
      reconnectDelay = 1000;
      lastAliveAt = Date.now();
      startHeartbeat();
      startStallWatch();
      console.log(`${tag} upstream connected:`, server.ws);
    });

    // The server answering our ping is the only thing that proves it is still
    // there. Silence does not: an open practice session sends nothing at all for
    // minutes on end, which is normal, and a connection that dies without a close
    // frame (a network partition, a box unplugged) leaves readyState at OPEN for
    // as long as the operating system keeps the TCP entry, which can be hours.
    //
    // This matters more than it used to. The live page decides whether it is off
    // air from this socket now, rather than from a silence timer, precisely so a
    // quiet practice session stays on screen — so the socket has to be honest
    // about being alive, or a race finished days ago would still be up there.
    upstream.on("pong", () => {
      lastAliveAt = Date.now();
    });

    upstream.on("message", (buf) => {
      noteUpstreamGap(Date.now());
      lastMessageAt = Date.now();
      lastAliveAt = Date.now(); // traffic proves liveness as well as a pong does
      let msg;
      try {
        msg = JSON.parse(buf.toString());
      } catch {
        return;
      }
      switch (msg.EventType) {
        case 200: // full snapshot — refreshes lap times
          ingestSnapshot(msg.Message);
          break;
        case 53: // per-car telemetry
          ingestTelemetry(msg.Message);
          break;
        case 108: // a collision (car vs car or car vs wall), for race control
          ingestCollision(msg.Message);
          break;
        default:
          noteUnknownEvent(msg);
          break;
      }
    });

    upstream.on("close", () => {
      stopHeartbeat();
      stopStallWatch();
      console.log(`${tag} upstream closed; reconnecting…`);
      scheduleReconnect();
    });
    upstream.on("error", (e) => {
      console.log(`${tag} upstream error:`, e.message);
      try {
        upstream.close();
      } catch {
        /* noop */
      }
    });
  }

  // Ping every HEARTBEAT_MS; when nothing has come back for two rounds, check
  // whether the server is actually gone before giving up on the socket.
  //
  // That second check exists because of what a week of Railway logs showed on
  // 2026-08-07: this server manager NEVER answers WebSocket pings, and an
  // empty server sends no messages either — so the old "no pong in 90s means
  // dead" rule tore down a perfectly healthy connection every ~91 seconds,
  // around the clock, on every configured server. Nearly ten thousand
  // reconnects in one week, all false alarms (the moment cars were on track,
  // the message flow counted as life and the churn stopped). So on silence we
  // now ask the manager's HTTP side instead: if the website answers, the box
  // is up and merely quiet — keep the socket. Only when HTTP is dead too is
  // the socket really orphaned; terminate() rather than close(), because a
  // peer that is gone never completes a closing handshake and close() would
  // sit in CLOSING forever.
  let probing = false; // one HTTP probe at a time; ticks during a probe skip
  function startHeartbeat() {
    stopHeartbeat();
    heartbeatTimer = setInterval(() => {
      if (Date.now() - lastAliveAt > HEARTBEAT_MS * 2) {
        if (probing) return;
        probing = true;
        const probed = upstream; // the socket this verdict is about — if the
        // connection dies and reconnects while the probe is in flight, the
        // result must not touch its successor.
        // The leaderboard, not the front page: "the website answers" is not
        // enough on its own. On 2026-09-25 the socket to nabs1 went dead in
        // the middle of a qualifying while the website kept answering, so
        // the probe kept vouching for it and the Live page said "No session
        // running" over a full grid. The leaderboard tells us whether anyone
        // is connected, and a connected driver streams telemetry nonstop —
        // silence on the socket while drivers are on the server means the
        // socket is lying, and it gets replaced.
        fetchUpstream(`${server.origin}/api/live-timings/leaderboard.json`, 10000).then((body) => {
          probing = false;
          let drivers = 0;
          if (body != null) {
            try {
              drivers = (JSON.parse(body)?.ConnectedDrivers || []).length;
            } catch {
              drivers = 0;
            }
          }
          if (body != null && drivers === 0) {
            // Server is up, the socket is just silent (empty track, and the
            // manager doesn't do pongs). Counts as proof of life.
            lastAliveAt = Date.now();
            return;
          }
          if (upstream !== probed) return;
          console.log(
            body != null
              ? `${tag} upstream silent for ${Math.round((Date.now() - lastAliveAt) / 1000)}s with ${drivers} driver(s) on the server; reconnecting`
              : `${tag} upstream unresponsive for ${Math.round((Date.now() - lastAliveAt) / 1000)}s and HTTP is down too; dropping it`
          );
          try {
            upstream.terminate();
          } catch {
            /* already gone */
          }
          // the close handler stops this timer and schedules the reconnect
        });
        return;
      }
      try {
        upstream.ping();
      } catch {
        /* the close handler will pick it up */
      }
    }, HEARTBEAT_MS);
  }

  // The quick check for a socket that is stuck mid-session (UPSTREAM_STALL_MS).
  function startStallWatch() {
    stopStallWatch();
    stallTimer = setInterval(() => {
      const now = Date.now();
      if (telemetryOnSocket && now - lastMessageAt > UPSTREAM_STALL_MS) {
        console.log(`${tag} upstream stalled: nothing for ${Math.round((now - lastMessageAt) / 1000)}s while cars were streaming; reconnecting`);
        const stuck = upstream;
        telemetryOnSocket = false; // once per socket
        try {
          stuck.terminate();
        } catch {
          /* already gone */
        }
        // the close handler stops this timer and schedules the reconnect
      }
      if (now - upstreamGaps.since >= GAP_REPORT_MS) {
        if (upstreamGaps.count) {
          console.log(
            `${tag} upstream pauses over 1s in the last ${Math.round((now - upstreamGaps.since) / 60000)} min: ${upstreamGaps.count}, longest ${(upstreamGaps.longestMs / 1000).toFixed(1)}s`
          );
        }
        upstreamGaps.count = 0;
        upstreamGaps.longestMs = 0;
        upstreamGaps.since = now;
      }
    }, STALL_CHECK_MS);
    stallTimer.unref?.();
  }

  function stopStallWatch() {
    if (stallTimer) clearInterval(stallTimer);
    stallTimer = null;
  }

  // A message came in: was the wait for it a pause worth counting? Only while
  // this socket carries telemetry, which comes five times a second: anything
  // over a second then is the connection, not the session.
  function noteUpstreamGap(now) {
    if (!telemetryOnSocket || !lastMessageAt) return;
    const gap = now - lastMessageAt;
    if (gap <= 1000) return;
    upstreamGaps.count += 1;
    if (gap > upstreamGaps.longestMs) upstreamGaps.longestMs = gap;
  }

  function stopHeartbeat() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }

  function scheduleReconnect() {
    if (reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      reconnectDelay = Math.min(reconnectDelay * 2, 15000); // backoff, capped
      connectUpstream();
    }, reconnectDelay);
  }

  // One ET53 frame: a single car's live telemetry.
  //
  // Pit-lane edges (IsInPits flipping) are only visible here, at telemetry
  // frequency — the recorder needs them the moment they happen, not at the next
  // ~30s snapshot. It gets the CLEANED flag: a flicker on a car at racing speed
  // used to mark a pit entry, and the stop that followed then reported a
  // pit-lane time counted from whenever that flicker happened.
  function ingestTelemetry(live) {
    lastMessageAt = Date.now();
    telemetryOnSocket = true;
    if (!live || typeof live.CarID !== "number") return;
    liveByCar.set(live.CarID, live);
    const guid = carIdToGuid.get(live.CarID);
    const inPits = guid ? pitFilter.read(guid, live.IsInPits, speedKmhOf(live)) : undefined;
    pitRecorder.onTelemetry(server.key, guid, live, inPits);
    if (guid) {
      const now = Date.now();
      deltaTracker.onFrame(guid, live.NormalisedSplinePos, now, !!inPits);
      gapTracker.onFrame(guid, live.NormalisedSplinePos, now);
      const pending = movedByGuid.get(guid);
      if (pending) {
        pending.list.push({ live, at: now });
        // Nobody watching the map asks for no frames; ten seconds is plenty.
        if (pending.list.length > POSITIONS_KEPT) {
          pending.list.shift();
          pending.cut = true;
        }
      } else movedByGuid.set(guid, { list: [{ live, at: now }], cut: false });
    }
    liveIncidents.onTelemetry(server.key, {
      guid,
      carId: live.CarID,
      kmh: speedKmhOf(live),
      pos: live.Pos,
      spline: live.NormalisedSplinePos,
      inPits,
      offM: offRoadMetres(live.Pos),
    });
    // Fast lane: followers of THIS car get its cockpit numbers now, not at the
    // next 700ms board tick.
    relayFollowedTelemetry(server.key, guid, live);
  }

  // Collisions go to the race control watch. The spline comes from the car's
  // own telemetry, for the outline map when there is no real one.
  let collisionsSeen = 0;
  function ingestCollision(m) {
    lastMessageAt = Date.now();
    collisionsSeen++;
    if (collisionsSeen === 1) console.log(`${tag} first collision event: ${JSON.stringify(m).slice(0, 400)}`);
    liveIncidents
      .onCollision(server.key, m, {
        guidForCar: (id) => carIdToGuid.get(id) || null,
        carIdForGuid: (guid) => status?.ConnectedDrivers?.Drivers?.[guid]?.CarInfo?.CarID ?? null,
        splineForGuid: (guid) => {
          const id = status?.ConnectedDrivers?.Drivers?.[guid]?.CarInfo?.CarID;
          return id == null ? null : liveByCar.get(id)?.NormalisedSplinePos ?? null;
        },
      })
      .catch((e) => console.warn(`${tag} collision: ${e.message}`));
  }

  // Every other event type is dropped, but once per type we say what it looked
  // like, so the logs show what else the server manager sends.
  const unknownSeen = new Set();
  function noteUnknownEvent(msg) {
    const et = msg?.EventType;
    if (et == null || et === 57 || unknownSeen.has(et) || unknownSeen.size > 40) return;
    unknownSeen.add(et);
    console.log(`${tag} event ${et}: ${JSON.stringify(msg.Message ?? null).slice(0, 300)}`);
  }

  function buildEntry(guid, d, onTrack) {
    const ci = d.CarInfo || {};
    const car = (d.Cars && ci.CarModel && d.Cars[ci.CarModel]) || null;
    const live = onTrack ? liveByCar.get(ci.CarID) || {} : {};
    const racePos = live.RacePosition ?? d.RacePosition ?? null;
    if (onTrack && racePos != null) lastRacePosByGuid.set(guid, racePos);

    const speedKmh = onTrack ? speedKmhOf(live) : null;
    // The pit flag the board is allowed to show: the raw one, run through the
    // filter that drops the flicker (pitFlag.js). A garaged car has no
    // telemetry to argue with, so the snapshot's word stands.
    const rawInPits = live.IsInPits ?? d.IsInPits ?? false;
    const inPits = onTrack ? pitFilter.read(guid, rawInPits, speedKmh) : !!rawInPits;

    // How long they have been in the lane, and how long they have been standing
    // in it. Both as instants rather than durations, so a board that has not
    // otherwise changed still compares equal and is not re-sent every tick.
    let pitSince = null;
    let stoppedSince = null;
    if (inPits) {
      pitSince = pitFilter.since(guid);
      if (speedKmh != null && speedKmh <= STOPPED_KMH) {
        if (!stoppedSinceByGuid.has(guid)) stoppedSinceByGuid.set(guid, Date.now());
      } else if (speedKmh != null) {
        stoppedSinceByGuid.delete(guid);
      }
      stoppedSince = stoppedSinceByGuid.get(guid) ?? null;
    } else {
      stoppedSinceByGuid.delete(guid);
    }

    const lapCount = car?.NumLaps ?? d.TotalNumLaps ?? 0;
    const spline = live.NormalisedSplinePos ?? d.NormalisedSplinePos ?? 0;
    const outLap = trackOutLap(guid, { inPits, lapCount, spline, onTrack });
    if (status?.SessionInfo?.Type === 3) {
      pitLoss.note(guid, { inPits, lapCount, onTrack });
      pitLoss.evaluate(guid, crossingsByGuid.get(guid), { inPits });
    }

    return {
      // The real GUID stays server-side (it keys the stint and race-position
      // maps above); what leaves the building is the pseudonymous stand-in.
      guid: publicDriverId(guid),
      // The roster rows this car is, by Steam id (refreshSteamIdentities). The
      // page tries these before the name.
      driverIds: driverIdsForGuid(guid),
      name: ci.DriverName || "—",
      initials: ci.DriverInitials || "",
      // AC reports 0 for a car that was never given a number. That is "no
      // number", not "number zero", and it was printing "#0" beside the name
      // of every guest and reserve on the board.
      raceNumber: ci.RaceNumber > 0 ? ci.RaceNumber : null,
      carModel: ci.CarModel || "",
      carName: ci.CarName || car?.CarName || "",
      carSkin: ci.CarSkin || "",
      // Not a competitor: the pace car. See looksLikeSafetyCar.
      isSafetyCar: looksLikeSafetyCar(ci.CarSkin, ci.CarModel),
      tyre: car?.TyreBestLap || ci.Tyres || "",
      // The tyre fitted RIGHT NOW (for the strategy view), as opposed to `tyre`
      // above which is the best-lap compound. Prefer a live telemetry field if the
      // upstream carries one, else the CarInfo's current tyre, else the best-lap
      // one as a last resort. All reverse-engineered, so fall through defensively.
      currentTyre: (onTrack ? live.Tyre ?? live.Tyres : null) ?? ci.Tyres ?? car?.TyreBestLap ?? null,
      stints: stintsFor(guid),
      onTrack,
      bestLapMs: car ? nsToMs(car.BestLap) : null,
      lastLapMs: car ? nsToMs(car.LastLap) : null,
      // epoch ms of the last completed lap — frontend ticks the live current-lap
      // clock from here (now - lastLapAt) for on-track drivers.
      lastLapAt: car?.LastLapCompletedTime ? Date.parse(car.LastLapCompletedTime) || null : null,
      lapCount,
      // Two decimals, not a whole number: on a long straight two cars are often
      // within a tenth of a km/h of each other, and rounding threw exactly the
      // digits away that tell them apart. The frontend decides how many of them
      // to print.
      topSpeed: car && car.TopSpeedBestLap ? Math.round(car.TopSpeedBestLap * 100) / 100 : null,
      sectors: sectorsOf(car?.BestLapSplits),
      // The lap being driven RIGHT NOW, sector by sector: the upstream fills
      // CurrentLapSplits as each split is crossed, so this is partial by nature
      // (S3 stays null until they cross the line) and that is the point — the
      // live page builds the lap up the way the race server's own timing page
      // does. Only for a car actually out there; a stored entry's leftover
      // splits belong to a lap that ended long ago.
      //
      // All three filled means the lap ENDED: the upstream leaves them sitting
      // there until the next lap's first split lands. They are passed on as
      // they came rather than blanked here, because how long to keep showing
      // them is a display question and the answer needs the viewer's clock: the
      // page holds them for ten seconds after the crossing, then starts sector
      // one counting. Blanking them here took that choice away and left the
      // whole first sector empty.
      currentSectors: onTrack ? sectorsOf(car?.CurrentLapSplits) : [null, null, null],
      // The driver's best sector times regardless of which lap they were set
      // on — the upstream keeps them separately from the best lap's splits, and
      // `sectors` above is the latter. They are different questions: a sector
      // set on a lap that was ruined afterwards is still the best sector that
      // driver has done, and on a timing screen that is the number that counts.
      // (potentialMs below is the sum of exactly these three.)
      bestSectors: sectorsOf(car?.BestSplits),
      potentialMs: potentialOf(car?.BestSplits),
      inPits,
      // Epoch ms, this server's clock: when they entered the pit lane, and when
      // they stopped moving in it. The page ticks both (on the board clock, see
      // the frontend's useNow) rather than the board resending a countdown.
      pitSince,
      stoppedSince,
      // Out of the pit lane and not yet across the line. Their lap clock counts
      // from a crossing that happened before the stop, so it is not a lap time
      // and the frontend says so rather than printing it.
      outLap,
      numPits: live.NumPits ?? d.NumPits ?? 0,
      // Cockpit readouts for the map's follow mode. Speed is the magnitude of
      // the ET53 velocity vector (m/s components -> km/h); gear stays in AC's
      // raw convention (0 = reverse, 1 = neutral, 2 = first) — translating is
      // the frontend's job. Only an on-track car streams telemetry.
      speedKmh: speedKmh == null ? null : Math.round(speedKmh),
      gear: onTrack ? live.Gear ?? null : null,
      rpm: onTrack ? live.EngineRPM ?? null : null,
      ping: live.Ping ?? d.Ping ?? null,
      drs: live.DRSActive ?? d.DRSActive ?? false,
      // Our own measurement first (services/liveDelta.js); the server
      // manager's figure only for a driver whose best lap we did not watch
      // whole. Nothing in the pit lane or on an out lap: there is no lap
      // being compared.
      deltaSelfMs:
        onTrack && !inPits && !outLap
          ? deltaTracker.deltaFor(guid, car ? nsToMs(car.BestLap) : null) ?? live.DeltaToSelf ?? d.DeltaToSelf ?? null
          : null,
      spline,
      // Real world position (X/Z ground plane) for the real-map dots. Only on-track
      // cars carry live telemetry, so it's null otherwise; rounded to keep the board
      // lean. The frontend projects it onto map.png with the ini's calibration.
      pos: onTrack && live.Pos ? { x: round1(live.Pos.X), z: round1(live.Pos.Z) } : null,
      // Race-session running order (from the high-frequency telemetry). A car
      // that left the server keeps its LAST known position (see lastRacePosByGuid)
      // so the finishing order survives the post-race exodus for a while.
      racePosition: racePos ?? lastRacePosByGuid.get(guid) ?? null,
    };
  }

  // --- Laps an admin has taken off the board --------------------------------
  //
  // A training time can be one that should not be on the board: driven on the
  // old version of the track, in conditions the rest of the field did not
  // have. An admin removes it (lib/liveLapBlocks.js), which takes it out of
  // the carried record — and would do nothing at all while the race server is
  // still sitting in the very session it was set in, because the server keeps
  // reporting it as that driver's session best for as long as that session
  // lasts, which between two race weekends is days.
  //
  // So the row is blanked here too. Not the driver: the LAP. The moment they
  // set a different time the server reports that instead, it matches nothing
  // that was removed, and they are back on the board — which is exactly what
  // removing a lap is meant to mean.
  //
  // Except the server only reports a different time once they BEAT the
  // removed one, and after a change that made the car slower nobody can (F1
  // Friday, Mugello, 2026-11-13: the whole field deleted their old times and
  // sat on a dash all afternoon). So the row takes the fastest clean lap we
  // watched them set in this session instead (lib/sessionCleanLaps.js), and
  // stays blank only until they have finished one.
  //
  // Practice only, like the carried laps themselves. A qualifying board or a
  // race classification is what happened in that session, and nothing an
  // admin does to the training board may quietly rewrite one.
  function applyRemovedLaps(byGuid, si) {
    const circuit = baseTrackOf(trackKeyOf(si.Track || "", si.TrackConfig || ""));
    const blocked = blockedKeysForScopes(boardScopes(server.key), circuit);
    if (!blocked.size) return false;
    let any = false;
    for (const [guid, e] of byGuid) {
      if (e.bestLapMs == null || !blocked.has(blockKey(guid, e.bestLapMs))) continue;
      any = true;
      // Everything on the row that belongs to that lap goes with it, the best
      // sectors included: a lap set under conditions nobody else had has
      // sectors to match, and leaving them would put the removed lap back on
      // the board one third at a time.
      e.bestLapMs = null;
      e.sectors = [null, null, null];
      e.bestSectors = [null, null, null];
      e.potentialMs = null;
      e.topSpeed = null;
      const own = cleanLaps.bestOf(guid);
      if (!own || blocked.has(blockKey(guid, own.lapTimeMs))) continue;
      // Their best sectors are the ones of the laps we counted, not the
      // server's: those are still the removed lap's, one third at a time.
      e.bestLapMs = own.lapTimeMs;
      e.sectors = carriedSectors(own.sectorsMs, own.bestSectorsMs);
      e.bestSectors = carriedSectors(own.bestSectorsMs, own.bestSectorsMs);
      e.potentialMs = potentialOfMs(own.bestSectorsMs);
    }
    // Whether a row lost its lap: the server's session-wide best sectors may
    // then be that lap's, and the colour pass below must not trust them.
    return any;
  }

  // --- Imported training bests ---------------------------------------------
  //
  // Practice only, and deliberately so. Between two race weekends the league's
  // server sits in an open practice session for days, and the race server keeps
  // exactly one of them: the session it is in. Every time that session hits its
  // time limit and restarts, every lap of the week so far leaves the board.
  //
  // So an admin hands the site the server manager's result files of those
  // sessions (lib/liveBestLaps.js explains what is kept and why it lives per
  // season), and this is where their laps land on the board. A qualifying
  // session or a race is a classification of what happened IN it — carrying a
  // training lap into either would be inventing a result, so neither is
  // touched.
  //
  // Faster wins, per driver. A driver already on the board who has beaten
  // their training best keeps their live lap; one who has not yet matched it
  // shows the training one; one who is not on the server at all becomes a row
  // of their own, which is the whole point — the board is supposed to hold the
  // week, not the last two hours of it.
  //
  // Hands back the quickest of each sector among the carried laps, so purple
  // can mean the board's best sector rather than only the session's.
  function applyImportedBests(byGuid, si) {
    const stored = currentBests(server.key, trackKeyOf(si.Track || "", si.TrackConfig || ""));
    const carriedBest = [null, null, null];
    for (const lap of stored) {
      (lap.bestSectorsMs || []).forEach((ms, i) => {
        if (i < 3 && ms != null && (carriedBest[i] == null || ms < carriedBest[i])) carriedBest[i] = ms;
      });
    }
    if (!stored.length) return carriedBest;

    // The laps a carried record contributes are the ones from BEFORE the
    // session the server is in: a file of that very session holds laps the
    // live board is already counting for whoever is on it. The session's
    // start is now minus how long it has run, in the server's seconds; with
    // no elapsed figure (an off-air snapshot) every carried lap counts.
    const elapsed = Number(si.ElapsedMilliseconds);
    const sessionStartSec = elapsed > 0 ? (Date.now() - elapsed) / 1000 : null;
    const lapsBefore = (lap) =>
      (lap.lapStamps || []).filter((t) => sessionStartSec == null || t < sessionStartSec).length;

    for (const lap of stored) {
      const live = byGuid.get(lap.steamId);
      if (!live) {
        // Nobody by that Steam id is on the server. Build the row the same way
        // every other row is built, from a driver record with no car data, and
        // put the one number we have onto it: no sectors, no last lap, no lap
        // count, because we genuinely do not know any of them. The table prints
        // a dash for each, which is what a stored driver's row already looks
        // like — the row is meant to read as an ordinary one, and does.
        //
        // `imported` is not a badge: the board draws these rows exactly like
        // the rest. It is how the admin preview can tell a lap the board is
        // carrying from one somebody set in the session on screen, which is
        // the difference between "nothing changes" and "this came from here".
        const entry = buildEntry(lap.steamId, {
          CarInfo: { DriverName: lap.name, CarModel: lap.car || "", CarName: lap.car || "" },
        }, false);
        entry.bestLapMs = lap.lapTimeMs;
        entry.sectors = carriedSectors(lap.sectorsMs, lap.bestSectorsMs);
        // The rest of the row, the way a live row has it: the week's best of
        // each sector and the potential they add up to, the laps done, the
        // last one completed, the tyre the best lap was set on. Pits and top
        // speed a result file does not carry, and the row says so with a dash.
        entry.bestSectors = carriedSectors(lap.bestSectorsMs, lap.bestSectorsMs);
        entry.potentialMs = potentialOfMs(lap.bestSectorsMs);
        entry.lapCount = lapsBefore(lap);
        entry.lastLapMs = lap.lastLapMs ?? null;
        entry.tyre = lap.tyre || "";
        entry.imported = true;
        byGuid.set(lap.steamId, entry);
        continue;
      }

      // A driver who is on the server: the week's laps are theirs too. The
      // lap count is this session's plus the week's from before it, so the
      // column means the same thing on every row — laps done on this track
      // this week; the last lap is this session's, or the week's until they
      // complete one. And the week's best sectors count for them, sector by
      // sector, whichever lap they were set on — the potential lap is a "best
      // of everything" question, and the week's laps are part of everything.
      live.lapCount = (live.lapCount || 0) + lapsBefore(lap);
      if (live.lastLapMs == null && lap.lastLapMs != null) live.lastLapMs = lap.lastLapMs;
      const weekBest = [0, 1, 2].map((i) => {
        const here = live.bestSectors?.[i]?.ms ?? null;
        const there = lap.bestSectorsMs?.[i] ?? null;
        return here == null ? there : there == null ? here : Math.min(here, there);
      });
      if (weekBest.some((ms, i) => ms != null && ms !== (live.bestSectors?.[i]?.ms ?? null))) {
        live.bestSectors = carriedSectors(weekBest, weekBest);
        live.potentialMs = potentialOfMs(weekBest);
      }

      if (live.bestLapMs != null && live.bestLapMs <= lap.lapTimeMs) {
        // Their live lap stays the best one, but green on its sectors is the
        // server's word for "their best of THIS session". A quicker sector of
        // theirs from earlier in the week makes that one not their best, and
        // the box says so.
        live.sectors.forEach((s, i) => {
          if (s && weekBest[i] != null) s.driversBest = s.ms === weekBest[i];
        });
        continue;
      }
      live.bestLapMs = lap.lapTimeMs;
      live.imported = true;
      // Everything on the row that belongs to the best lap follows the lap:
      // the server's own splits of the carried lap, and the tyre it was set
      // on. The top speed is something a result file does not carry, so the
      // cell goes blank rather than keeping the displaced lap's figure — a
      // number that belongs to another lap is worse than a dash.
      live.sectors = carriedSectors(lap.sectorsMs, weekBest);
      live.tyre = lap.tyre || live.tyre;
      live.topSpeed = null;
    }
    return carriedBest;
  }

  // The sum of three best sectors, or null while any is unknown — the same
  // answer potentialOf gives for a live car's BestSplits.
  function potentialOfMs(bestMs) {
    if (!bestMs || bestMs.some((ms) => ms == null)) return null;
    return bestMs[0] + bestMs[1] + bestMs[2];
  }

  // Three sector boxes for a carried lap, in the shape sectorsOf builds for a
  // live one, so the same pass below colours them: purple if they equal the
  // session's best sector, green if they are this driver's own best of that
  // sector — which is what the server's IsDriversBest flag means for a live
  // lap, and what comparing against the week's best sectors means here. A lap
  // whose file had no usable splits gets three blanks.
  function carriedSectors(sectorsMs, bestMs) {
    if (!sectorsMs) return [null, null, null];
    return sectorsMs.map((ms, i) =>
      ms == null ? null : { ms, best: false, driversBest: bestMs?.[i] != null && ms === bestMs[i], cuts: 0 }
    );
  }

  // What the frontend gets. Usually the live board; for RESULT_HOLD_MS after a
  // race session ended, the frozen final classification instead (a race result
  // must survive the server cycling back to practice). A new RACE or
  // QUALIFYING session releases the hold immediately; a practice with
  // somebody out on track releases it COOLDOWN_HOLD_MS after that was first
  // seen (see the constant for why).
  function getBoard() {
    const type = status?.SessionInfo?.Type;
    const key = status ? sessionKeyOf(status.SessionInfo || {}, status.TrackInfo || {}) : null;
    const silentFor = Date.now() - lastMessageAt;
    const silent = !!status && silentFor > SILENCE_ENDS_SESSION_MS;

    // A race or qualifying that has gone silent is over: freeze its final
    // classification once, exactly as a session change would have, and hold it
    // for the usual time. Reached once per session key.
    if (silent && (type === 3 || type === 2) && endedBySilenceKey !== key) {
      endedBySilenceKey = key;
      if (!finishedRace && type === 3) {
        const board = buildBoard();
        if (board.ok && board.session) {
          board.session = { ...board.session, remainingMs: 0, finished: true, endedBySilence: true };
          finishedRace = { board, until: Date.now() + RESULT_HOLD_MS, key };
        }
      }
    }

    if (finishedRace) {
      // Released by its own clock, or by a NEW race or qualifying — not by the
      // very session the result is of, which is still the snapshot on file when
      // the server went quiet rather than moving on.
      const newSession = (type === 3 || type === 2) && key !== finishedRace.key;
      if (Date.now() > finishedRace.until || newSession) {
        finishedRace = null;
      } else if (!silent && someoneDriving()) {
        // Nobody is driving on a silent server, whatever the last snapshot's
        // pit flags say; the cool-down release is for a live practice only.
        finishedRace.drivingSince ??= Date.now();
        if (Date.now() - finishedRace.drivingSince > COOLDOWN_HOLD_MS) finishedRace = null;
      }
      if (finishedRace) return { ...finishedRace.board, connected: upstreamOpen(), stale: silentFor > STALE_MS, lastDataAt: lastMessageAt, updatedAt: Date.now() };
    }

    // A silent race or qualifying whose result has been shown (or was never
    // buildable) is off air, not a live board from hours ago. A practice is
    // left as it is: its entry list and best laps are worth keeping up.
    if (silent && (type === 3 || type === 2) && endedBySilenceKey === key) {
      return { ok: false, connected: upstreamOpen(), server: server.key, session: null, entries: [], stale: true, lastDataAt: lastMessageAt, updatedAt: Date.now() };
    }
    return buildBoard();
  }

  // Whether a connected, non-spectating driver is out of the pits in the
  // session the server is on now. The snapshot's own pit flag, not the
  // telemetry's: a quiet server sends no telemetry, and thirty seconds of lag
  // on a three-minute window does not matter.
  function someoneDriving() {
    for (const d of Object.values(status?.ConnectedDrivers?.Drivers || {})) {
      if (d?.CarInfo?.IsSpectator) continue;
      if (!(d?.IsInPits ?? false)) return true;
    }
    return false;
  }

  // Build the clean board we hand to the frontend.
  function buildBoard() {
    if (!status) {
      return { ok: false, connected: upstreamOpen(), server: server.key, session: null, entries: [], updatedAt: Date.now() };
    }
    const si = status.SessionInfo || {};
    const ti = status.TrackInfo || {};
    const connected = status.ConnectedDrivers?.Drivers || {};
    const disconnected = status.DisconnectedDrivers?.Drivers || {};
    const sessionBestMs = nsToMs(status.BestLap);

    // Merge stored (disconnected) + on-track (connected) drivers, keyed by GUID;
    // a currently-connected entry overrides its stored counterpart.
    const byGuid = new Map();
    for (const [guid, d] of Object.entries(disconnected)) {
      if (d.CarInfo?.IsSpectator) continue;
      byGuid.set(guid, buildEntry(guid, d, false));
    }
    for (const [guid, d] of Object.entries(connected)) {
      if (d.CarInfo?.IsSpectator) continue;
      byGuid.set(guid, buildEntry(guid, d, true));
    }
    // In a race, drivers the upstream has already forgotten (left the server,
    // aged out of DisconnectedDrivers) come back from our own roster so the
    // classification stays complete until the session changes.
    const resurrected = new Set(); // public ids of roster-only entries
    if (si.Type === 3) {
      for (const [guid, d] of raceRosterByGuid) {
        if (!byGuid.has(guid)) {
          const e = buildEntry(guid, d, false);
          byGuid.set(guid, e);
          resurrected.add(e.guid);
        }
      }
    }
    // The week's imported training bests, before anything is ranked or gapped:
    // an imported lap is a lap like any other once it is on a row. Laps an
    // admin has removed come off first, so a carried lap can take the place of
    // a live one that was taken off the board.
    let carriedBestSectors = [null, null, null];
    let serverBestsRemoved = false;
    if (si.Type === 1) {
      serverBestsRemoved = applyRemovedLaps(byGuid, si);
      carriedBestSectors = applyImportedBests(byGuid, si);
    }
    // Best laps with their splits are what the lap comparison learns the
    // circuit's sector lines from (lib/sectorLines.js). Cheap per build: a
    // split already seen is one map lookup.
    try {
      noteBoard(trackKeyOf(si.Track || "", si.TrackConfig || ""), byGuid);
    } catch {
      /* never worth a board build */
    }

    const entries = [...byGuid.values()];
    // Best sectors no full lap backs up (a cut the server did not count): out
    // of the boxes, the potential lap and the purple below
    // (lib/impossibleSectors.js).
    const droppedSectors = dropImpossibleSectors(entries);

    // No telemetry for STALE_MS means nobody is out there, whatever the last
    // snapshot's flags say: a car on track streams telemetry continuously. So
    // a stale board carries no "driving now", no safety car and no on-track
    // count — the numbers that made a two-hour-old race look live.
    const stale = Date.now() - lastMessageAt > STALE_MS;
    if (stale) {
      for (const e of entries) {
        e.onTrack = false;
        e.inPits = true;
      }
    }

    // Ranking. A RACE orders by the actual running order (telemetry
    // RacePosition, held for leavers) — sorting a race by best lap made the
    // board's leader flip on every quick lap. Other sessions keep the hot-lap
    // ranking: fastest best lap first; drivers without a lap go last.
    const isRace = si.Type === 3;

    // Getting this wrong would cost a real driver their place, so the safety-car
    // flag only takes effect while safety cars are the small minority of the
    // field they always are in a league round. A session where a quarter of the
    // grid looks like a pace car is something else entirely — a mixed-class
    // event, a bad skin name — and is left exactly as it was.
    const scSeen = entries.filter((e) => e.isSafetyCar).length;
    if (!isRace || scSeen === 0 || scSeen > Math.max(1, Math.floor(entries.length / 4))) {
      for (const e of entries) e.isSafetyCar = false;
    }

    if (isRace) {
      // A resurrected leaver's held position goes stale as the race moves on:
      // a lap-3 quitter would sit mid-field for the rest of the evening. So a
      // leaver who has fallen more than a lap behind the leader is classified
      // at the BOTTOM, by distance covered — a DNF, the way a timing tower
      // shows one. A driver who left on (or near) full distance keeps their
      // held position: that is the finisher who closed the game after the
      // flag, the exact case the roster exists for.
      const maxLaps = entries.reduce((m, e) => Math.max(m, e.lapCount || 0), 0);
      const dropped = (e) => resurrected.has(e.guid) && (e.lapCount || 0) < maxLaps - 1;
      // Once the leader has taken the flag the order is no longer where the
      // cars are on the road but who crossed the line when: laps first, then
      // the server's own timestamp of each car's last completed lap. The
      // running order (RacePos) keeps moving through the cool-down lap and
      // re-issues the slots of drivers who log off, and it put the car that
      // finished third fourth on the frozen result of Most, 2026-09-04, with
      // the gaps on the same screen saying otherwise.
      const over = raceFlagAt != null;
      const guidOf = over ? new Map([...byGuid].map(([g, e]) => [e, g])) : null;
      const finishedAt = (e) => {
        const list = crossingsByGuid.get(guidOf.get(e));
        const lap = e.lapCount || 0;
        return list?.find((c) => c.lap === lap)?.at ?? null;
      };
      entries.sort((a, b) => {
        // The safety car is not in the race, so it is not in the order either:
        // it sits below the classified runners however far up the road it is.
        if (a.isSafetyCar !== b.isSafetyCar) return a.isSafetyCar ? 1 : -1;
        if (over) {
          const la = a.lapCount || 0;
          const lb = b.lapCount || 0;
          if (la !== lb) return lb - la;
          const ta = finishedAt(a);
          const tb = finishedAt(b);
          if (ta != null && tb != null && ta !== tb) return ta - tb;
          if (ta != null && tb == null) return -1; // a known crossing beats an unknown one
          if (tb != null && ta == null) return 1;
          // Same lap, no usable times: the running-order rules below decide.
        }
        const da = dropped(a);
        const db = dropped(b);
        if (da !== db) return da ? 1 : -1;
        if (da && db) {
          return (b.lapCount || 0) - (a.lapCount || 0) || (a.racePosition ?? 99) - (b.racePosition ?? 99);
        }
        if (a.racePosition != null && b.racePosition != null) {
          if (a.racePosition !== b.racePosition) return a.racePosition - b.racePosition;
          // Same slot (the sim re-issues a leaver's position to the next car):
          // more laps first, then the car still on the server.
          if ((a.lapCount || 0) !== (b.lapCount || 0)) return (b.lapCount || 0) - (a.lapCount || 0);
          return a.onTrack === b.onTrack ? 0 : a.onTrack ? -1 : 1;
        }
        if (a.racePosition != null) return -1;
        if (b.racePosition != null) return 1;
        return (b.lapCount || 0) - (a.lapCount || 0) || (b.spline || 0) - (a.spline || 0);
      });
    } else {
      entries.sort((a, b) => {
        if (a.bestLapMs && b.bestLapMs) return a.bestLapMs - b.bestLapMs;
        if (a.bestLapMs) return -1;
        if (b.bestLapMs) return 1;
        return (b.lapCount || 0) - (a.lapCount || 0);
      });
    }
    // Sector colours: the upstream per-lap "IsBest" flag is unreliable (it can
    // mark a sector best that's since been beaten on another lap). Recompute
    // "purple" against the session's actual best sector times (top-level
    // BestSplits, ordered by SplitIndex — see splitsByIndex); "green" (driver's
    // own best sector) keeps the IsDriversBest flag.
    //
    // In practice the board also carries the week's imported laps, and their
    // sectors are part of the board: the quickest S1 of the week is purple
    // whether it was set an hour ago or on Monday. Without them a live sector
    // went purple while a quicker one sat two rows up in green.
    // A sector taken out above is no one's best, the session's included; the
    // quickest that is left on the board stands in for it.
    //
    // Same when a removed lap was taken off a row: the server's own session
    // bests are very likely that lap's sectors, so the rows decide instead.
    const sessionBestSectors = splitsByIndex(status.BestSplits).map((sp, i) => {
      const keep = (ms) => (ms == null || droppedSectors[i].has(ms) ? null : ms);
      const candidates = [serverBestsRemoved ? null : keep(sp ? nsToMs(sp.SplitTime) : null), keep(carriedBestSectors[i])];
      if (droppedSectors[i].size || serverBestsRemoved) for (const e of entries) candidates.push(keep(e.bestSectors?.[i]?.ms ?? null));
      const known = candidates.filter((ms) => ms != null);
      return known.length ? Math.min(...known) : null;
    });
    for (const e of entries) {
      for (const row of [e.sectors, e.currentSectors]) {
        row.forEach((s, i) => {
          if (s) s.best = sessionBestSectors[i] != null && s.ms === sessionBestSectors[i];
        });
      }
    }

    // Gap is measured against the current leader's best lap (P1 = 0.000).
    const leaderBestMs = entries.find((e) => e.bestLapMs)?.bestLapMs || null;
    // The session's actual fastest lap, which is a different question. In
    // practice and qualifying the board is sorted by lap time, so the first
    // entry holds it and the two agree — but a race is sorted by running order,
    // and there the leader is very often not the quickest. The header card says
    // "session best" and now means it.
    const competitors = entries.filter((e) => !e.isSafetyCar);
    const fastestLapMs = competitors.reduce(
      (best, e) => (e.bestLapMs && (best == null || e.bestLapMs < best) ? e.bestLapMs : best),
      null
    );
    entries.forEach((e, i) => {
      e.position = i + 1;
      e.gapToBestMs = e.bestLapMs && leaderBestMs ? e.bestLapMs - leaderBestMs : null;
    });

    // --- Race gap ------------------------------------------------------------
    // gapToBestMs above compares two fastest laps, set at two unrelated moments.
    // That is the right question in practice and qualifying and the wrong one in
    // a race, where what matters is how far up the road the leader is NOW. So a
    // race also gets gapToLeaderMs / intervalMs (to the car ahead) and lapsDown,
    // measured off the line crossings; practice and qualifying leave them null
    // and keep using the lap gap.
    if (isRace) {
      // crossingsByGuid is keyed by the real Steam id, which never leaves this
      // module — the entries carry the pseudonym. Walk back through the map the
      // entries were built from to pair them up again.
      const realGuid = new Map([...byGuid].map(([guid, entry]) => [entry, guid]));
      const crossedAt = (entry, lap) => {
        const list = crossingsByGuid.get(realGuid.get(entry));
        return list?.find((c) => c.lap === lap)?.at ?? null;
      };
      // How far this car was behind that one when they last crossed the same
      // line. Null when either of them hasn't been seen crossing it (too far
      // back, or joined after).
      //
      // The timing loops round the lap answer first (gapTracker): the same
      // subtraction, but at the last of 500 points the car behind passed, so
      // the gap is a few metres old rather than up to a lap. The line
      // crossings stay as the fallback for a car whose trace has a hole.
      const gapBetween = (behind, ahead) => {
        const live = gapTracker.gap(
          realGuid.get(behind),
          realGuid.get(ahead),
          ahead.lastLapMs || ahead.bestLapMs || 0
        );
        if (live != null) return live;
        const lap = Math.min(behind.lapCount || 0, ahead.lapCount || 0);
        if (lap < 1) return null;
        const mine = crossedAt(behind, lap);
        const theirs = crossedAt(ahead, lap);
        if (mine == null || theirs == null) return null;
        // Crossed that lap FIRST, yet ranked behind: the two facts disagree,
        // which happens when a car that has left the server holds a position
        // the race has since moved past. Clamping that to zero would print
        // "0.000" — the one number a reader would take as certain. Unknown.
        return mine >= theirs ? mine - theirs : null;
      };

      const running = entries.filter((e) => !e.isSafetyCar);
      running.forEach((e, i) => {
        const leader = running[0]; // there is one, or this loop doesn't run
        const ahead = i > 0 ? running[i - 1] : null;
        // Laps down, with the correction every timing tower needs: for the few
        // seconds between the leader crossing the line and the car behind doing
        // the same, the counters differ by one without anybody having been
        // lapped. That car is simply further round the lap — which is the two
        // splines COMPARED, not either of them trusted as a measurement.
        let down = (leader.lapCount || 0) - (e.lapCount || 0);
        if (down === 1 && e.onTrack && leader.onTrack && (e.spline || 0) > (leader.spline || 0)) down = 0;
        // Negative means more laps than the leader has — the same disagreement
        // gapBetween guards against. Not "level with the leader": unknown.
        e.lapsDown = Math.max(0, down);
        e.gapToLeaderMs = down === 0 ? gapBetween(e, leader) : null;
        // The car ahead on the same lap — with the same line correction as
        // above, so the interval does not blank for the seconds between the
        // car ahead crossing the line and this one doing the same.
        let behindAhead = ahead ? (ahead.lapCount || 0) - (e.lapCount || 0) : null;
        if (behindAhead === 1 && e.onTrack && ahead.onTrack && (e.spline || 0) > (ahead.spline || 0)) behindAhead = 0;
        e.intervalMs = behindAhead === 0 ? gapBetween(e, ahead) : null;
      });
      // The pace car is not racing anybody.
      for (const e of entries) {
        if (!e.isSafetyCar) continue;
        e.lapsDown = 0;
        e.gapToLeaderMs = null;
        e.intervalMs = null;
      }
    } else {
      for (const e of entries) {
        e.lapsDown = 0;
        e.gapToLeaderMs = null;
        e.intervalMs = null;
      }
    }

    // Session remaining time (Time is in minutes; ElapsedMilliseconds from the
    // last full snapshot). Frontend ticks it down locally between snapshots.
    const remainingMs =
      si.Time > 0 ? Math.max(0, si.Time * 60000 - (si.ElapsedMilliseconds || 0)) : null;

    return {
      ok: true,
      connected: upstreamOpen(),
      server: server.key,
      stale,
      lastDataAt: lastMessageAt,
      session: {
        type: sessionTypeName(si.Type),
        name: si.Name || "",
        serverName: si.ServerName || "",
        track: si.Track || "",
        // AC's own layout id: decides whether the circuit's default corners
        // fit (lib/trackProfile.js), for the corner tips on the map.
        layout: si.TrackConfig || "",
        // The same key the telemetry store files a lap under (lib/telemetryLaps
        // .js), so "which track is this board on" is one string both sides
        // agree on — the admin import matches the two by it.
        trackKey: trackKeyOf(si.Track || "", si.TrackConfig || ""),
        trackName: ti.name || si.Track || "",
        country: ti.country || "",
        ambientTemp: si.AmbientTemp ?? null,
        roadTemp: si.RoadTemp ?? null,
        weather: si.WeatherGraphics || "",
        bestLapMs: fastestLapMs ?? sessionBestMs,
        // Counted over the competitors: a pace car in the field would otherwise
        // make a 39-car race read as 40, and the "fastest lap" line under the
        // leader would be open to a car that is not in the race.
        driverCount: competitors.length,
        onTrackCount: competitors.filter((e) => e.onTrack).length,
        // Is the pace car out there right now? Sitting in its garage all evening
        // (which is where it usually is) does not count, and neither does the
        // lap it spends coming back in.
        safetyCar: entries.some((e) => e.isSafetyCar && e.onTrack && !e.inPits),
        // The green light, so the opening lap can be timed (see sessionStartedAt).
        startedAt: sessionStartedAt,
        // The car actually leading the race — never the safety car, and never a
        // driver who happens to hold the fastest lap. Null outside a race.
        leaderName: isRace ? competitors[0]?.name ?? null : null,
        // How many laps the leader still has to do, for a lap-limited race.
        lapsLeft: isRace && si.Laps > 0 ? Math.max(0, si.Laps - (competitors[0]?.lapCount ?? 0)) : null,
        sessionIndex: si.CurrentSessionIndex ?? 0,
        sessionCount: si.SessionCount ?? 1,
        remainingMs,
        // Lap-based sessions (races) carry their distance; the strategy view sizes
        // its shared axis off this so bars read as "of the race", not "of the leader".
        raceLaps: si.Laps > 0 ? si.Laps : null,
        // Real overhead-map calibration when available (see loadTrackMap); null
        // tells the frontend to fall back to the stylised circuit outline.
        map: currentMapCalib(si, status.TrackMapData),
        // Where the circuit's two sector lines are, in percent of the lap, for
        // the map's sector colours. Learned from laps (lib/sectorLines.js), so
        // null at a circuit nobody has recorded a matching lap on yet: the map
        // then draws the track in one colour rather than guessing thirds.
        sectorLines: sectorLinesFor(trackKeyOf(si.Track || "", si.TrackConfig || "")),
        // What a pit stop has cost in this race so far, { ms, stops }, for the
        // map's pit window. Null outside a race and before the first stop.
        pitLoss: isRace ? pitLoss.result() : null,
        // The leader has taken the flag: the race is decided and the cars
        // still out are on their cool-down lap. The map's pit window goes away.
        chequered: isRace && raceFlagAt != null,
      },
      entries,
      updatedAt: Date.now(),
    };
  }

  // How far into the race that is on air RIGHT NOW, in seconds — or null when
  // this server is not running one.
  //
  // The reason it exists is the in-game report button. A report fired mid-race
  // knows the moment it happened as a wall clock and nothing else, and the one
  // figure a steward actually wants — how far into the session to drag the
  // replay — could only be worked out after the round's result file was
  // imported, which is hours later. The session is on air while the button is
  // being pressed, so the figure is knowable at that instant: this hands it
  // over. See routes/reports.js POST /ingest.
  //
  // Measured from `sessionStartedAt`, which is the same anchor the board's
  // opening-lap timer uses: the start of the SESSION, grid wait included, which
  // is also where the replay file begins. That is what makes this number and
  // the one derived from the archive afterwards mean the same thing.
  //
  // Null rather than a guess whenever the reading cannot be trusted: no
  // snapshot recently (a dead socket keeps the last one forever), not a race,
  // no anchor yet, or a figure outside any plausible session length.
  function raceSecond() {
    const si = status?.SessionInfo;
    if (!si || si.Type !== 3) return null;
    if (sessionStartedAt == null) return null;
    if (!lastSnapshotAt || Date.now() - lastSnapshotAt > STALE_MS) return null;
    const second = Math.round((Date.now() - sessionStartedAt) / 1000);
    return second >= 0 && second <= MAX_SESSION_S ? second : null;
  }

  // The Steam GUIDs on this server racing under `name` right now. The in-game
  // report button only knows the name the driver typed into Content Manager,
  // which is often nothing like the one on the roster ("Urmaggedon" for urma),
  // while the server knows exactly whose car that is.
  function guidsForName(name) {
    const want = normName(name);
    if (!want || !lastSnapshotAt || Date.now() - lastSnapshotAt > STALE_MS) return [];
    const out = [];
    for (const [guid, d] of Object.entries(status?.ConnectedDrivers?.Drivers || {})) {
      if (normName(d?.CarInfo?.DriverName) === want) out.push(guid);
    }
    return out;
  }

  // The cars that moved since the last call, as [public id, x, z, spline, age]
  // rows for the map, or null when there is nothing to send. `age` is how many
  // ms before `now` the reading was taken: the page places every reading on
  // this server's clock and plays them back at an even pace, so a frame the
  // network delayed does not stop the cars (see useSmoothCars). Nothing while a
  // finished race's result is held: the board shows the classification then,
  // and live positions would drag its frozen cars back onto the track.
  // Rounded like the board's own pos; the spline to five places (centimetres
  // on any circuit), where the board's raw float would double the frame.
  //
  // A car can have several readings waiting, oldest first, and then has one
  // row for each. Normally that is one: the race server sends every 200ms and
  // a frame goes out every 200ms. Several mean the connection to the race
  // server stalled and then handed over everything it had held back at once:
  // all of them stamped with the same moment, the moment they finally got
  // here. They were taken evenly between the car's previous reading and the
  // newest one, so that is where they are put back, and the page can play the
  // stretch the cars drove instead of jumping them to the end of it.
  function takePositions(now = Date.now()) {
    if (finishedRace || movedByGuid.size === 0) {
      movedByGuid.clear();
      return null;
    }
    const rows = [];
    for (const [guid, { list, cut }] of movedByGuid) {
      // Readings that waited here for somebody to open the map, rather than
      // in a stalled connection, are history by now: the newest is enough.
      const usable = list.filter((r, i) => r.live.Pos && (i === list.length - 1 || now - r.at <= POSITIONS_BACKLOG_MS));
      if (!usable.length) continue;
      const id = publicDriverId(guid);
      const newest = usable[usable.length - 1].at;
      const k = usable.length;
      const before = sentAtByGuid.get(guid);
      // Even steps from the previous reading sent. A car the map has not had
      // for a while (new, or back from somewhere) gets the race server's own
      // pace instead, counted back from the newest.
      const step =
        k > 1 && !cut && before != null && newest - before > 0 && newest - before <= k * POSITIONS_SPREAD_MAX_MS
          ? (newest - before) / k
          : POSITIONS_UPSTREAM_MS;
      usable.forEach((r, i) => {
        const at = k > 1 ? Math.min(r.at, newest - (k - 1 - i) * step) : r.at;
        const spline = Math.round((r.live.NormalisedSplinePos ?? 0) * 1e5) / 1e5;
        rows.push([id, round1(r.live.Pos.X), round1(r.live.Pos.Z), spline, Math.max(0, Math.round(now - at))]);
      });
      sentAtByGuid.set(guid, newest);
    }
    movedByGuid.clear();
    return rows.length ? rows : null;
  }

  return {
    key: server.key,
    connect: connectUpstream,
    getBoard,
    takePositions,
    raceSecond,
    guidsForName,
    getTrackMapPng: () => trackMap?.png || null,
    // The AC folder names of the circuit on air, for the live map's sector
    // colours (lib/trackMaps.js liveCentreLine). Null with no session loaded.
    getTrackIds: () => {
      const si = status?.SessionInfo;
      return si?.Track ? { track: si.Track, layout: si.TrackConfig || "" } : null;
    },
    // Size of every per-relay structure that can grow, for the memory
    // diagnostics. Counts only — the point is spotting the one that climbs.
    stats: () => ({
      connected: upstreamOpen(),
      lastMessageAgoS: lastMessageAt ? Math.round((Date.now() - lastMessageAt) / 1000) : null,
      cars: liveByCar.size,
      stintDrivers: stintsByGuid.size,
      heldPositions: lastRacePosByGuid.size,
      crossingDrivers: crossingsByGuid.size, // capped at CROSSINGS_KEPT each
      deltaDrivers: deltaTracker.size(), // four 2 KB buffers each at most
      gapDrivers: gapTracker.size(), // one 4 KB buffer each

      raceRoster: raceRosterByGuid.size,
      resultHold: !!finishedRace,
      trackMapKb: trackMap?.png ? Math.round(trackMap.png.length / 1024) : 0,
      collisionsSeen,
    }),
    // Test hooks (state is per-relay, so tests drive an unconnected instance).
    __accumulateStints: accumulateStints,
    __stintsFor: stintsFor,
    __ingest: ingestSnapshot,
    __mapKey: () => trackMapKey,
    __telemetry: ingestTelemetry,
    __collision: ingestCollision,
    __getBoard: getBoard,
    __reset() {
      stintsByGuid.clear();
      raceRosterByGuid.clear();
      lastRacePosByGuid.clear();
      crossingsByGuid.clear();
      deltaTracker.clear();
      gapTracker.clear();
      pitLoss.clear();
      pitFilter.clear();
      outLapByGuid.clear();
      lastSplineByGuid.clear();
      stoppedSinceByGuid.clear();
      liveByCar.clear();
      movedByGuid.clear();
      sentAtByGuid.clear();
      finishedRace = null;
      raceFlagAt = null;
      stintSessionKey = null;
      status = null;
      sessionStartedAt = null;
      startedAtKey = null;
      lastSnapshotAt = 0;
      lastMessageAt = 0;
      endedBySilenceKey = null;
      trackMapKey = null;
      trackMap = null;
      practiceKey = null;
      practiceElapsed = 0;
      lastResetAlertAt = 0;
      practiceStampsByGuid.clear();
      cleanLaps.session(null, null);
    },
  };
}

// All configured relays, keyed by server key. Created up front (no sockets yet
// — initLiveTiming connects them), so REST reads before init don't crash.
const relays = new Map(LIVE_SERVERS.map((s) => [s.key, createRelay(s)]));

function relayFor(key) {
  return relays.get(key) || relays.get(DEFAULT_SERVER_KEY);
}

// Public board read. `serverKey` optional — default: the first server (the old
// single-server behaviour).
//
// The board names the server it came from. That is not decoration: with a
// switch on the page, the difference between "the button says Server 2" and
// "this data IS Server 2" is the whole failure mode, and without the key on the
// payload neither the page nor anyone debugging it can tell the two apart. It
// also lets the frontend show the switch's true position after a reconnect,
// rather than trusting what it last clicked.
//
// NO_SERVER (a series that races on none of ours) gets an empty board rather
// than the first server's: that one is somebody else's session. Connected and
// fresh, so the Live page settles on "No session running" instead of trying
// to reconnect to a server that does not exist.
export function getBoard(serverKey) {
  if (serverKey === NO_SERVER) {
    return { ok: true, connected: true, stale: false, noServer: true, session: null, entries: [], serverKey: null, updatedAt: Date.now() };
  }
  const relay = relayFor(serverKey);
  return { ...relay.getBoard(), serverKey: relay.key };
}

export function getTrackMapPng(serverKey) {
  return serverKey === NO_SERVER ? null : relayFor(serverKey).getTrackMapPng();
}

export function getTrackIds(serverKey) {
  return serverKey === NO_SERVER ? null : relayFor(serverKey).getTrackIds();
}

// How far into a live race we are, in seconds, for something that has to stamp
// itself with "this happened N seconds into the session" while the session is
// still running (routes/reports.js POST /ingest).
//
// `serverKey` is the server the round's SERIES is assigned to, and it is asked
// first — with two servers the league can run two races at once, and the round
// a report belongs to knows which one it is. But that assignment is admin
// managed and can be out of date, so a server that turns out not to be racing
// falls through to the one that is. Two races on air at the same time and no
// usable assignment is genuinely ambiguous: null, and the report keeps its
// wall-clock anchor alone until the result file settles the question.
//
// `only` asks that one server and nothing else: for a caller that KNOWS which
// server the car is on (liveCarForName below), another server's clock is
// another race's, and no figure is the right answer when this one has none.
export function liveRaceSecond(serverKey, { only = false } = {}) {
  const preferred = serverKey && relays.has(serverKey) ? relays.get(serverKey).raceSecond() : null;
  if (preferred != null || only) return preferred;
  const running = [...relays.values()].map((r) => r.raceSecond()).filter((s) => s != null);
  return running.length === 1 ? running[0] : null;
}

// Whose car is called `name` on a live server, as a Steam GUID, or null when no
// server has it or two different people share it. Every server is asked: the
// report does not say which one it came from.
export function liveGuidForName(name) {
  const found = new Set();
  for (const relay of relays.values()) for (const g of relay.guidsForName(name)) found.add(g);
  return found.size === 1 ? [...found][0] : null;
}

// The same car with the server it is on: { guid, serverKey }. On a Division 2
// evening that server is the race the driver is in, which a name alone does
// not say. Null when no server has the name, when two people share it, or
// when one person shows on two servers at once.
export function liveCarForName(name) {
  const found = [];
  for (const relay of relays.values()) for (const guid of relay.guidsForName(name)) found.push({ guid, serverKey: relay.key });
  return found.length === 1 ? found[0] : null;
}

function normName(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

// Live-timing internals for the memory diagnostics (services/memoryDiagnostics
// .js): how many frontend viewers hang on our socket, how many ids the
// pseudonym cache holds, and each relay's growable structures. `clientWss` is
// set once the frontend WebSocket exists — before initLiveTiming (or in tests)
// the honest answer is simply zero viewers.
let clientWss = null;

// The follow fast-lane. The 700ms board tick is fine for the tables, but the
// cockpit readout (speed/gear/revs) next to a followed car looked laggy next
// to the server manager's own page, which repaints on every telemetry message.
// So a client may declare ONE car it follows ({follow: <public id>} on the
// socket, see initLiveTiming); that car's numbers are then relayed the moment
// its ET53 arrives. A tiny message, one car, only to its followers — the
// broadcast cadence for everyone else stays untouched.
function relayFollowedTelemetry(serverKey, guid, live) {
  if (!clientWss || !guid) return;
  let json = null; // built lazily — most ticks nobody follows this car
  for (const c of clientWss.clients) {
    if (c.readyState !== WebSocket.OPEN || c.isDemo || !c.followGuid) continue;
    if ((c.serverKey || DEFAULT_SERVER_KEY) !== serverKey) continue;
    if (c.followGuid !== publicDriverId(guid)) continue;
    json ??= JSON.stringify({
      car: {
        guid: publicDriverId(guid),
        speedKmh: live.Velocity
          ? Math.round(Math.hypot(live.Velocity.X || 0, live.Velocity.Y || 0, live.Velocity.Z || 0) * 3.6)
          : null,
        gear: live.Gear ?? null,
        rpm: live.EngineRPM ?? null,
      },
    });
    try {
      c.send(json);
    } catch {
      /* dead socket — ws will clean it up */
    }
  }
}

export function getLiveStats() {
  return {
    viewers: clientWss ? clientWss.clients.size : 0,
    publicIds: publicIdCache.size,
    servers: Object.fromEntries([...relays].map(([key, r]) => [key, r.stats()])),
  };
}

// What the viewer sockets were still holding on the last broadcast tick.
//
// The suspicion behind the race-night memory climb is buffered payloads rather
// than the JS heap (see CLIENT_HEARTBEAT_MS): a socket nobody reads keeps every
// board ws has handed it, and none of that shows up in a heap snapshot. The
// broadcast loop already reads bufferedAmount per viewer to decide whether to
// drop the socket, so the numbers are free — this just keeps the last tick's
// total and worst offender around for the memory diagnostics to print.
//
// Sampling only, no behaviour. `sampledAt` stays null until the broadcast loop
// has run once at all — that is, until initLiveTiming has built the client
// socket server (before that, and in tests, there is nothing to sample). A tick
// with nobody connected is still a sample: it writes zeros, so the reading is
// always "right now", never a stale race-night high-water mark left behind.
let viewerBufferStats = { viewers: 0, totalBufferedBytes: 0, maxBufferedBytes: 0, sampledAt: null };

export function getViewerBufferStats() {
  return viewerBufferStats;
}

// Test hook: the stint accumulator carries per-relay state; tests drive a
// dedicated detached relay (never connected) and reset between cases.
const testRelay = createRelay({ key: "test", origin: "https://test.invalid", ws: "wss://test.invalid" });
export const __testing = {
  accumulateStints: testRelay.__accumulateStints,
  stintsFor: testRelay.__stintsFor,
  ingest: testRelay.__ingest,
  mapKey: testRelay.__mapKey,
  telemetry: testRelay.__telemetry,
  getBoard: testRelay.__getBoard,
  takePositions: testRelay.takePositions,
  raceSecond: testRelay.raceSecond,
  reset: testRelay.__reset,
  buildSteamIdentities,
  setSteamIdentities: (map) => {
    driverIdsBySteam = map;
  },
};

// ---- Demo board -------------------------------------------------------------
// A fabricated session so the map + strategy views can be demonstrated with no
// real cars on track. Dev/opt-in only (see DEMO_ENABLED). Built once from the
// active season's real drivers (so the frontend's name→team-colour matcher
// lights the dots up); splines and lap counts are derived from elapsed time on
// every read, so motion stays smooth and deterministic without mutation.
let demoState = null;
let demoBuilding = false;

// Deterministic, varied stint patterns so the strategy bars look like a real
// mid-race spread of one-, two- and three-stoppers. Mixed short codes and long
// names on purpose (the compound mapping understands both), one supersoft opener,
// one still-empty slot (no laps yet) and a couple of clearly-current stints that
// keep growing in getDemoBoard. `grow` marks a car still adding laps.
function seedDemoStints(i) {
  const patterns = [
    // Uses only the league's real compounds (HS/SS/S/M/H), so the demo shows the
    // actual colour scheme (no ultrasoft — the league doesn't run it).
    { stints: [["S", 8], ["M", 14]], grow: true }, // current medium, still running
    { stints: [["SS", 6], ["S", 11]], grow: true }, // supersoft opener, current soft growing
    { stints: [["M", 22]] },
    { stints: [] }, // no laps yet — shows the empty placeholder slot
    { stints: [["Soft", 5], ["Soft", 9], ["Medium", 7]] },
    { stints: [["Hard", 20]] },
    { stints: [["HS", 7], ["S", 10]] },
    { stints: [["Medium", 12], ["Hard", 10]] },
    { stints: [["S", 9], ["M", 8], ["S", 6]] },
    { stints: [["Medium", 16]], grow: true },
    { stints: [["HS", 4], ["Hard", 18]] },
    { stints: [["SS", 6], ["Soft", 12]] },
  ];
  const p = patterns[i % patterns.length];
  return { stints: p.stints.map(([tyre, laps]) => ({ tyre, laps })), grow: !!p.grow };
}

async function ensureDemoState() {
  if (demoState || demoBuilding) return;
  demoBuilding = true;
  let roster = [];
  try {
    // The demo grid uses the primary series' active roster (several seasons can
    // be active now — one per series).
    const { getActiveSeason } = await import("./seasonService.js");
    const active = await getActiveSeason(prisma);
    const drivers = await prisma.driver.findMany({
      where: { seasonId: active?.id, tier: { in: [1, 2] } },
      select: { name: true },
      orderBy: { tier: "asc" },
      take: 12,
    });
    roster = drivers.map((d) => d.name).filter(Boolean);
  } catch {
    /* DB not ready — fall back to generic names below */
  }
  if (roster.length < 6) {
    roster = ["13bot", "Takoda", "Siggsta", "Steve", "Tball", "JoMilan", "Rikko", "mtimmis", "VxxVitra", "SirTiblet", "ThatDudeGuest", "Rookie"];
  }
  demoState = {
    startedAt: Date.now(),
    track: "monza",
    trackName: "Autodromo di Monza",
    cars: roster.slice(0, 12).map((name, i) => {
      const { stints, grow } = seedDemoStints(i);
      const last = stints[stints.length - 1] || null;
      return {
        guid: `demo-${i}`,
        name,
        raceNumber: i + 2,
        // Starting spline: the field strung out over about half the lap
        // (some 45 seconds, leader to last), not round the whole of it.
        base: (11 - i) * 0.05,
        // Spline per second: a lap of about 81-83s, the quickest and slowest a
        // second and a half apart, like a real field. It was ten seconds a lap
        // apart before, and after half an hour of demo every car was lapped.
        speed: 0.0123 - (i % 5) * 0.00006,
        pitsAround: i === 5 ? 0.62 : i === 10 ? 0.31 : null, // a couple of pit cars
        stints,
        grow, // a still-current stint that keeps adding laps
        currentTyre: last?.tyre ?? null,
        // The same for everyone: they are all in the same race. (Each car's
        // own stint total made them look laps apart from the first second.)
        lapBase: DEMO_START_LAP,
      };
    }),
  };
  demoBuilding = false;
}

// The fabricated board, in one of two flavours.
//
// "race" is the original: a 30-lap race, running order by distance covered.
// "practice" is the same twelve cars on the same circuit with the clock running
// instead of a lap count, ordered by best lap. It exists because the practice
// layout is the one nobody can look at on a Tuesday: a race can at least be
// imagined from the race demo, but a practice board with cars actually out
// there only happens when drivers are online, which is exactly when nobody
// wants to be changing it.
// Where the demo's sector lines are, as a share of the lap. Deliberately the
// same three numbers the current-lap splits use below: the running sector is
// measured as (time since the line) minus (the splits already in), so cuts that
// disagreed with the spline thresholds made it go negative and print 0.000 for
// the first moments of every sector.
const DEMO_CUT = [0.34, 0.33, 0.33];

// Made-up cockpit numbers for the map's follow readout, so it can be looked at
// without a race on: fast on the straights, slow in the corners, five of each
// per lap, with a gear and revs that go with the speed. Raw AC gear numbering
// (2 = first), like the real board.
function demoCockpit(spline, inPits) {
  if (inPits) return { speedKmh: 60, gear: 3, rpm: 5200 };
  const speed = Math.round(150 + 170 * (0.5 + 0.5 * Math.cos(spline * Math.PI * 2 * 5)));
  const gear = Math.min(8, 1 + Math.ceil(speed / 42));
  const rpm = Math.round(6500 + ((speed % 42) / 42) * 5000);
  return { speedKmh: speed, gear: gear + 1, rpm };
}

// A lap time cut into three sectors.
function demoSectors(lapMs) {
  const cut = DEMO_CUT;
  return cut.map((share) => ({ ms: Math.round(lapMs * share), best: false, driversBest: true, cuts: 0 }));
}

// A driver's best sectors: their best lap's splits, each a little quicker,
// by an amount that rotates with the driver index.
function demoBestSectors(lapMs, idx) {
  const off = [((idx * 37) % 90) + 10, ((idx * 53) % 90) + 10, ((idx * 71) % 90) + 10];
  return DEMO_CUT.map((share, i) => ({
    ms: Math.max(1, Math.round(lapMs * share) - off[i]),
    best: false,
    driversBest: true,
    cuts: 0,
  }));
}

// The same, but only as far round as the car has got. Nulls after that, exactly
// as the upstream leaves them (see sectorsOf), so the display builds the lap up
// rather than showing three times that have not been set yet.
function demoCurrentSectors(lapMs, spline) {
  const done = spline < DEMO_CUT[0] ? 0 : spline < DEMO_CUT[0] + DEMO_CUT[1] ? 1 : 2;
  const cut = DEMO_CUT;
  return [0, 1, 2].map((i) =>
    i < done ? { ms: Math.round(lapMs * cut[i]), best: false, driversBest: false, cuts: 0 } : null
  );
}

// Made-up race control incidents for the demo board, so the markers and the
// list can be looked at on a Tuesday. A new one every 15 seconds.
export function getDemoIncidents(kind = "race") {
  if (!DEMO_ENABLED) return null;
  const board = getDemoBoard(kind);
  const cars = board.entries || [];
  if (!cars.length) return { session: board.session, stopped: [], incidents: [] };
  const STEP = 15000;
  const now = Date.now();
  const start = demoState?.startedAt || now;
  const last = Math.floor(now / STEP);
  const incidents = [];
  for (let b = last; b > last - 10; b--) {
    const a = cars[b % cars.length];
    const o = cars[(b * 7 + 3) % cars.length];
    const type = ["car", "env", "car", "stopped"][b % 4];
    const at = b * STEP;
    incidents.push({
      id: `demo-${b}`,
      type,
      driverGuid: a.guid,
      driverName: a.name,
      carId: b % cars.length,
      otherGuid: type === "car" && o.guid !== a.guid ? o.guid : null,
      otherName: type === "car" && o.guid !== a.guid ? o.name : null,
      otherCarId: null,
      at,
      raceMs: Math.max(0, at - start),
      x: null,
      z: null,
      spline: ((b * 0.137) % 1 + 1) % 1,
      speedKmh: type === "stopped" ? null : 16 + ((b * 13) % 70),
      endedAt: type === "stopped" && b < last - 2 ? at + 20000 : null,
      status: b < last - 5 ? "done" : "open",
    });
  }
  const s = cars[Math.floor(now / 60000) % cars.length];
  // One or two cars out at a time, a new one every ten seconds.
  const tick = Math.floor(now / 10000);
  const offTrack = [cars[tick % cars.length], ...(tick % 3 === 0 ? [cars[(tick + 5) % cars.length]] : [])].map((c, i) => ({
    guid: c.guid,
    name: c.name,
    since: tick * 10000 - i * 3000,
    metres: 3 + ((tick + i) % 9),
  }));
  return {
    session: board.session,
    stopped: [{ guid: s.guid, name: s.name, since: now - 7000 }],
    offTrack,
    incidents,
  };
}

function getDemoBoard(kind = "race") {
  const practice = kind === "practice";
  if (!demoState) {
    return { ok: false, connected: false, demo: true, stale: false, session: null, entries: [], updatedAt: Date.now() };
  }
  const secs = (Date.now() - demoState.startedAt) / 1000;
  // The race starts over every DEMO_LOOP_S, so a demo left running all
  // evening still looks like a race and not like a field lapped five times.
  const raceSecs = practice ? secs : secs % DEMO_LOOP_S;
  const entries = demoState.cars.map((c, idx) => {
    const prog = c.base + c.speed * raceSecs; // total laps of progress (fractional)
    const spline = ((prog % 1) + 1) % 1;
    const lapsDone = Math.floor(prog);
    // A pit car dips off track for a slice of each lap near its pit window.
    const inPits = c.pitsAround != null && Math.abs(spline - c.pitsAround) < 0.04;
    // Grow the current stint over the demo's lifetime so the "still out there"
    // live indicator has something to tick up (fresh copy so state stays pure) —
    // capped at the demo race distance so a long-running demo can't outgrow
    // the strategy view's race-length axis.
    const stints = c.stints.map((s) => ({ ...s }));
    if (c.grow && stints.length) {
      const room = Math.max(0, DEMO_RACE_LAPS - stints.reduce((a, s) => a + s.laps, 0));
      stints[stints.length - 1].laps += Math.min(room, Math.floor(secs / 12));
    }
    return {
      guid: c.guid,
      name: c.name,
      initials: c.name.slice(0, 3).toUpperCase(),
      raceNumber: c.raceNumber,
      carName: "",
      tyre: c.currentTyre,
      currentTyre: c.currentTyre,
      stints,
      pos: null, // demo has no real world positions — uses the stylised map
      // Mirrors the real board, where onTrack means CONNECTED (a car sitting in
      // the pit lane is still on the server); the pit state rides on inPits.
      onTrack: true,
      inPits,
      bestLapMs: 80000 + idx * 180,
      lastLapMs: 80500 + idx * 200,
      // Each car crossed the line when ITS current lap began (spline progress),
      // so the "current lap" clocks tick apart like a real field — one shared
      // timestamp made every clock run in lockstep.
      lastLapAt: Date.now() - Math.round(spline * (80500 + idx * 200)),
      lapCount: c.lapBase + lapsDone,
      // Fractional, like the real thing (see buildEntry), so the demo exercises
      // the two decimals the timing table prints.
      topSpeed: Math.round((330.4 - idx * 1.37) * 100) / 100,
      // The three splits of that best lap. Roughly a 41/38/21 circuit, which is
      // close enough to Monza to look like a lap and is the only thing the
      // sector chips need to exercise their three colours. The flags are set
      // once the whole field is known (below): purple belongs to the session's
      // fastest, not to whoever is being built at the time.
      sectors: demoSectors(80000 + idx * 180),
      // A few hundredths under the best lap's splits, shuffled per driver, so
      // the session's best sectors land on different cars than the best lap —
      // which is the whole point of keeping the two apart.
      bestSectors: demoBestSectors(80000 + idx * 180, idx),
      // The lap being driven RIGHT NOW, filling up as the car goes round: S1
      // lands a third of the way in, S2 two thirds, S3 at the line. This is
      // what a hot lap looks like from the outside, and without it the practice
      // board has nothing to tick.
      currentSectors: demoCurrentSectors(80500 + idx * 200, spline),
      // No sector times in the demo, but an ideal lap the table can sort by:
      // a few tenths under each car's best, as a real one always is.
      potentialMs: 80000 + idx * 180 - (140 + idx * 9),
      numPits: Math.max(0, c.stints.length - 1),
      ping: 30 + idx,
      drs: false,
      deltaSelfMs: null,
      ...demoCockpit(spline, inPits),
      spline,
      // Filled in below from actual race progress, so the demo has real
      // overtakes (exercises the Driving-Now / projection flip animations).
      racePosition: 0,
      position: 0,
      gapToBestMs: idx === 0 ? 0 : idx * 300,
      _prog: prog,
    };
  });
  // Order by distance covered — the cars run at slightly different speeds, so
  // the running order genuinely changes over time, like a real race.
  entries.sort((a, b) => b._prog - a._prog);
  const leadProg = entries[0]?._prog ?? 0;
  entries.forEach((e, i) => {
    e.position = i + 1;
    e.racePosition = i + 1;
    // Same shape the real board ships, so the race columns are exercised here
    // too — a field missing from the demo is a column that reads blank in every
    // dev session, which is exactly where it gets looked at first. Including
    // the real board's rule that a car laps down has no interval either.
    e.isSafetyCar = false;
    e.lapsDown = Math.floor(leadProg - e._prog);
    e.gapToLeaderMs = e.lapsDown === 0 ? Math.round((leadProg - e._prog) * 82000) : null;
    const ahead = i > 0 ? entries[i - 1] : null;
    e.intervalMs =
      ahead && Math.floor(ahead._prog) === Math.floor(e._prog)
        ? Math.round((ahead._prog - e._prog) * 82000)
        : null;
  });
  // _prog is read across rows above (each car against the one ahead), so it can
  // only be dropped once every row is done with it.
  for (const e of entries) delete e._prog;
  // Purple per sector, decided over the whole field like the real thing.
  for (const i of [0, 1, 2]) {
    let best = null;
    for (const e of entries) {
      const sec = e.sectors?.[i];
      if (sec && (!best || sec.ms < best.ms)) best = sec;
    }
    if (best) best.best = true;
  }
  // In practice the board is ranked by best lap, not by distance covered, and
  // the race-only numbers have no meaning: nobody is "a lap down" in a session
  // everyone is driving on their own.
  if (practice) {
    entries.sort((a, b) => (a.bestLapMs ?? Infinity) - (b.bestLapMs ?? Infinity));
    const leadBest = entries[0]?.bestLapMs ?? null;
    entries.forEach((e, i) => {
      e.position = i + 1;
      e.racePosition = null;
      e.lapsDown = 0;
      e.gapToLeaderMs = null;
      e.intervalMs = null;
      e.gapToBestMs = leadBest != null && e.bestLapMs != null ? e.bestLapMs - leadBest : null;
    });
  }
  return {
    ok: true,
    connected: true,
    demo: true,
    stale: false,
    session: {
      type: practice ? "Practice" : "Race",
      name: practice ? "Demo Practice" : "Demo Race",
      serverName: "NABS demo session (not a real race)",
      track: demoState.track,
      trackName: demoState.trackName,
      country: "Italy",
      ambientTemp: 26,
      roadTemp: 34,
      weather: "3_clear",
      // The FASTEST lap, not the leader's — the demo is ordered by distance
      // covered, so those are different cars, exactly as in a real race.
      bestLapMs: entries.reduce((b, e) => (e.bestLapMs && (b == null || e.bestLapMs < b) ? e.bestLapMs : b), null),
      driverCount: entries.length,
      onTrackCount: entries.filter((e) => e.onTrack).length,
      safetyCar: false,
      leaderName: practice ? null : entries[0]?.name ?? null,
      // A practice session counts down a clock, not laps. The countdown is
      // built from the demo's own age so it actually moves while you watch.
      lapsLeft: practice ? null : Math.max(0, DEMO_RACE_LAPS - (entries[0]?.lapCount ?? 0)),
      sessionIndex: 0,
      sessionCount: practice ? 3 : 1,
      remainingMs: practice ? Math.max(0, 60 * 60000 - Math.round(secs * 1000)) : 32 * 60000,
      raceLaps: practice ? null : DEMO_RACE_LAPS, // the strategy axis runs the race distance
      map: null, // the demo carries no world positions — stylised outline only
      // The demo's own cuts, so the map's sector colours line up with the
      // sector times the board builds.
      sectorLines: [DEMO_CUT[0] * 100, (DEMO_CUT[0] + DEMO_CUT[1]) * 100],
      // A learned stop cost, so the map's pit window shows its "learned" state.
      pitLoss: practice ? null : { ms: 21500, stops: 3 },
    },
    entries,
    updatedAt: Date.now(),
  };
}

// Which fabricated board a client asked for, if any: ?demo=1 is the race,
// ?demo=practice the practice session. Null means the real thing.
function demoKindOf(req) {
  if (!DEMO_ENABLED) return null;
  const m = /[?&]demo=([a-z0-9]+)/i.exec(req?.url || "");
  if (!m) return null;
  const v = m[1].toLowerCase();
  return v === "practice" ? "practice" : v === "1" ? "race" : null;
}

// The race server a client asked for on the WS URL (?server=<key>), if any.
// This is the Live page's switch arriving on a fresh connection; an unknown key
// is ignored so the series assignment still decides.
function serverOf(req) {
  const m = /[?&]server=([a-z0-9-]+)/i.exec(req?.url || "");
  const key = m ? m[1].toLowerCase() : null;
  return isValidServerKey(key) ? key : null;
}

// The series slug a client asked for on the WS URL (?series=<slug>), if any.
function seriesOf(req) {
  const m = /[?&]series=([a-z0-9-]+)/i.exec(req?.url || "");
  return m ? m[1].toLowerCase() : null;
}

// Attach the frontend-facing WebSocket and start the upstream connections.
// Which (series, active season) each race server's board carries training
// times for (lib/liveBestLaps.js explains why the season is part of it). The
// series → server assignment is admin managed and the active season moves on
// a few times a year, so this is re-read every minute rather than once: the
// day the new season is switched on, last season's Baku times leave the board
// within the minute, and nobody deletes anything.
export async function refreshBoardScopes() {
  try {
    const [series, map] = await Promise.all([
      dbListSeries(prisma, { includePrivate: true }),
      readLiveServerMap(prisma),
    ]);
    const byServer = new Map(LIVE_SERVERS.map((s) => [s.key, []]));
    for (const s of series) {
      const { key, off } = serverAssignment(map, s.slug);
      // On no server: no board carries its training times, so no reset of
      // either server asks about them and no practice lap is filed under it.
      if (off) continue;
      const season = await resolveSeason(prisma, null, { includePrivate: true, series: s.slug });
      const n = Number(season?.number) || 0;
      if (n > 0) byServer.get(key)?.push({ series: s.slug, season: n });
    }
    for (const [key, scopes] of byServer) setBoardScopes(key, scopes);
  } catch (e) {
    // The board stays what it was; the next minute tries again.
    console.warn("[live] board scopes not refreshed:", e?.message || e);
  }
}
const SCOPES_REFRESH_MS = 60_000;

export function initLiveTiming(server) {
  for (const r of relays.values()) r.connect();
  refreshBoardScopes();
  setInterval(refreshBoardScopes, SCOPES_REFRESH_MS).unref?.();
  // On the same minute: a result import that stamps a new Steam id, or a
  // person link made in the admin, reaches the board within it.
  refreshSteamIdentities();
  setInterval(refreshSteamIdentities, SCOPES_REFRESH_MS).unref?.();

  const wss = new WebSocketServer({ server, path: "/api/live/ws" });
  clientWss = wss; // memory diagnostics read the viewer count from here

  // A socket that errors with no 'error' listener re-throws inside ws, and an
  // uncaught exception ends the process — which here is the whole site, the API
  // and the downloads, not just live timing. Sockets die for entirely ordinary
  // reasons on race night (a phone leaving wifi mid-frame, a proxy resetting an
  // idle connection), so this needs a listener on both the server and every
  // client. There is nothing to do about it beyond not dying: ws closes the
  // socket itself, and the next broadcast simply skips it.
  wss.on("error", (e) => console.error("[live] client WS server error:", e.message));

  wss.on("connection", async (ws, req) => {
    ws.on("error", (e) => console.error("[live] client socket error:", e.message));
    // Liveness for the sweep below. The browser's own stack answers the ping,
    // so this flips back to true for every viewer that still exists.
    ws.isAlive = true;
    ws.on("pong", () => {
      ws.isAlive = true;
    });
    // Read straight off the URL, before anything is awaited: the message
    // handler below needs it to put the server switch back, and a message can
    // arrive while the setup further down is still waiting on the database.
    ws.seriesSlug = seriesOf(req);
    // What a client may say to us: which car it follows (the map's focus
    // mode), whether it shows the map, and which server it watches. Anything
    // else on the socket is ignored.
    ws.on("message", (buf) => {
      try {
        const m = JSON.parse(buf.toString());
        if ("follow" in m) {
          ws.followGuid = typeof m.follow === "string" && m.follow.length <= 64 ? m.follow : null;
        }
        // The map is on screen (true) or gone (false): the position fast-lane.
        if ("positions" in m) ws.wantsPositions = m.positions === true;
        // The Live page's server switch, mid-connection. Sending it rather than
        // reconnecting matters on race night: a reconnect drops the socket,
        // re-runs the backoff and repaints the page from empty, where this
        // simply hands over the other board on the next line.
        //
        // null is not "ignore this", it is the switch being put BACK: the
        // viewer chose their series' own server again. Treating it as invalid
        // left the button showing one server while the socket kept feeding the
        // other, which is worse than not having the switch at all.
        if ("server" in m) {
          const wanted = m.server;
          const apply = (key) => {
            ws.serverKey = key;
            // Answer at once instead of leaving the viewer on the old board
            // until the next broadcast: the switch is a click, and a click that
            // does nothing for most of a second reads as broken.
            try {
              ws.send(JSON.stringify(getBoard(key)));
            } catch {
              /* dead socket — ws will clean it up */
            }
          };
          if (isValidServerKey(wanted)) apply(wanted);
          else if (wanted == null) {
            // Back to the admin's assignment for this viewer's series, read
            // fresh so a change made in the meantime is picked up here too.
            serverKeyForSeries(prisma, ws.seriesSlug)
              .then(apply)
              .catch(() => apply(DEFAULT_SERVER_KEY));
          }
          // Anything else (a typo, a server that has been retired) is left
          // alone: the viewer keeps the board they were on.
        }
      } catch {
        /* not a follow message — ignore */
      }
    });
    ws.demoKind = demoKindOf(req);
    ws.isDemo = !!ws.demoKind;
    if (ws.isDemo) await ensureDemoState();
    // Which race server this client follows: resolved once, from the series it
    // passes on the URL (admin-managed assignment; default = first server).
    ws.serverKey = DEFAULT_SERVER_KEY;
    try {
      // An explicit ?server= wins, so a reconnect keeps the viewer on the board
      // they switched to instead of snapping back to their series' default
      // mid-session.
      ws.serverKey = serverOf(req) || (await serverKeyForSeries(prisma, ws.seriesSlug));
    } catch {
      /* settings unreadable — stay on the default server */
    }
    // send a snapshot immediately so the board paints without waiting a tick
    try {
      ws.send(JSON.stringify(ws.isDemo ? getDemoBoard(ws.demoKind) : getBoard(ws.serverKey)));
    } catch {
      /* noop */
    }
  });

  // The last frame each board variant went out as: the serialized board with
  // its timestamp blanked, and when we sent it. Keyed by server key (plus the
  // demo), exactly like the per-tick build below.
  const lastFrameByKey = new Map();

  // The frame to send for one board, or null when there is nothing to say.
  //
  // A board that is byte-for-byte what this variant last received is not worth
  // sending again, and the finished-race hold makes that the normal case rather
  // than a corner one: for RESULT_HOLD_MS (fifteen minutes) after the flag the
  // classification is frozen, and every viewer was handed the same unchanging
  // result about one and a half times a second for the whole quarter of an hour.
  //
  // `updatedAt` has to sit outside the comparison or none of this works: it is
  // Date.now() on every build, so no two boards ever compare equal. It is
  // blanked for the comparison only — the board that goes on the wire carries
  // the real value, so "when was this frame produced" means on the frontend
  // exactly what it always did.
  //
  // Blanking mutates the board, which is safe because every path that produces
  // one returns a fresh object (buildBoard, the frozen-result copy, the demo).
  //
  // The demo board never reaches this as "unchanged": its splines and lap clocks
  // are derived from Date.now() on every read, so it moves on every tick — which
  // is the point of it.
  function frameFor(key, board, now) {
    const at = board.updatedAt;
    board.updatedAt = 0;
    const cmp = JSON.stringify(board);
    const prev = lastFrameByKey.get(key);
    if (prev && prev.cmp === cmp && now - prev.at < KEEPALIVE_MS) return null;
    lastFrameByKey.set(key, { cmp, at: now });
    board.updatedAt = at;
    return JSON.stringify(board);
  }

  setInterval(() => {
    const now = Date.now();
    if (wss.clients.size === 0) {
      viewerBufferStats = { viewers: 0, totalBufferedBytes: 0, maxBufferedBytes: 0, sampledAt: now };
      return;
    }
    // Build each variant at most once per tick (demo + one per server), then
    // fan out to the clients following it. Note that the board is still BUILT
    // every tick even when it is not sent: getBoard() is what expires a
    // finished race's frozen result (see the hold in the relay), and it must
    // keep being asked at the old cadence.
    const frameByKey = new Map(); // key -> json to send, or null when unchanged
    // One entry per demo flavour (race, practice), built at most once a tick and
    // only when somebody is actually watching that one.
    const demoFrames = new Map();
    let viewers = 0;
    let totalBuffered = 0;
    let maxBuffered = 0;
    for (const c of wss.clients) {
      if (c.readyState !== WebSocket.OPEN) continue;
      // OPEN can go stale between the check and the send (the socket dies in
      // between), and one client's failure must not cost the rest of the grid
      // its update — so each send stands on its own, same as the snapshot sent
      // on connect.
      // A socket still carrying a backlog is not reading. Writing more into it
      // only grows the backlog, so drop it instead: ws would otherwise hold
      // every unsent board for as long as the TCP entry survives. terminate()
      // rather than close(), for the same reason as upstream — a peer that is
      // already gone never finishes a closing handshake.
      // Read once: it is both the drop criterion and the sample the memory
      // diagnostics report (getViewerBufferStats).
      const buffered = c.bufferedAmount;
      viewers += 1;
      totalBuffered += buffered;
      if (buffered > maxBuffered) maxBuffered = buffered;
      if (buffered > MAX_BUFFERED_BYTES) {
        console.log(`[live] dropping a viewer socket with ${Math.round(buffered / 1024)} kB unsent`);
        try {
          c.terminate();
        } catch {
          /* already gone */
        }
        continue;
      }
      try {
        if (c.isDemo) {
          // One cached frame per flavour, exactly like the per-server ones.
          const dk = c.demoKind || "race";
          if (!demoFrames.has(dk)) demoFrames.set(dk, frameFor(`demo:${dk}`, getDemoBoard(dk), now));
          const frame = demoFrames.get(dk);
          if (frame) c.send(frame);
        } else {
          const key = c.serverKey || DEFAULT_SERVER_KEY;
          if (!frameByKey.has(key)) frameByKey.set(key, frameFor(key, getBoard(key), now));
          const frame = frameByKey.get(key);
          // Nothing new for this board. A viewer who joined during a quiet spell
          // is not left waiting by that: the connection handler above sends them
          // the current board the moment they arrive, and "current" is by
          // definition the very frame being skipped here.
          if (frame) c.send(frame);
        }
      } catch {
        /* dead socket — ws will clean it up */
      }
    }
    viewerBufferStats = { viewers, totalBufferedBytes: totalBuffered, maxBufferedBytes: maxBuffered, sampledAt: now };
  }, BROADCAST_MS);

  // The position fast-lane: one frame per server per tick, built only when a
  // viewer of that server asked for it, then handed to each of them.
  setInterval(() => {
    if (wss.clients.size === 0) return;
    const frameByKey = new Map(); // key -> json, or null when no car moved
    for (const c of wss.clients) {
      if (!c.wantsPositions || c.isDemo || c.readyState !== WebSocket.OPEN) continue;
      if (c.bufferedAmount > POSITIONS_MAX_BUFFERED) continue;
      const key = c.serverKey || DEFAULT_SERVER_KEY;
      if (!frameByKey.has(key)) {
        const now = Date.now();
        const rows = relayFor(key).takePositions(now);
        frameByKey.set(key, rows ? JSON.stringify({ p: rows, t: now }) : null);
      }
      const frame = frameByKey.get(key);
      if (!frame) continue;
      try {
        c.send(frame);
      } catch {
        /* dead socket — ws will clean it up */
      }
    }
  }, POSITIONS_MS);

  // Ping every viewer; anything that has not answered since the last round is
  // gone and leaves wss.clients here rather than lingering for hours.
  setInterval(() => {
    for (const c of wss.clients) {
      if (c.isAlive === false) {
        try {
          c.terminate();
        } catch {
          /* already gone */
        }
        continue;
      }
      c.isAlive = false;
      try {
        c.ping();
      } catch {
        /* the next round terminates it */
      }
    }
  }, CLIENT_HEARTBEAT_MS);

  console.log(
    `[live] frontend WS ready on /api/live/ws (servers: ${LIVE_SERVERS.map((s) => s.key).join(", ")})` +
      (DEMO_ENABLED ? " (demo available via ?demo=1)" : "")
  );
}
