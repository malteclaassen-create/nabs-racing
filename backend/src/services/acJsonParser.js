// ---------------------------------------------------------------------------
// Assetto Corsa race-result JSON parser + fuzzy driver matching.
// Parses Content Manager / AC Server "RACE" result files. The order of the
// Result[] array is the finishing order. Per-driver telemetry (contacts, cuts,
// overtakes, consistency, penalties) is distilled by telemetryExtractor.js.
// ---------------------------------------------------------------------------
import { extractTelemetry, countCarContacts, CONTACT_DEFAULTS } from "./telemetryExtractor.js";
import { findPitFile, loadPitStops, pitTrackKey } from "../lib/pitEventsStore.js";
import { basename } from "node:path";
import { suggestCoDriver, carGuidsOf } from "../lib/coDrivers.js";

// Re-exported for callers/tests that historically imported them from here.
export { countCarContacts, CONTACT_DEFAULTS };

// Levenshtein distance (iterative, O(n*m)).
function levenshtein(a, b) {
  a = a.toLowerCase();
  b = b.toLowerCase();
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array(n + 1);
  const cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = cur[j];
  }
  return prev[n];
}

function normalize(s) {
  return (s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // strip accents
    .replace(/[^a-z0-9]/g, ""); // strip punctuation/spaces
}

// Similarity score in [0,1] combining normalized Levenshtein + substring bonus.
function similarity(acName, driver) {
  const a = normalize(acName);
  const candidates = [driver.name, driver.discordName, driver.id];
  let best = 0;
  for (const c of candidates) {
    const b = normalize(c);
    if (!a || !b) continue;
    const dist = levenshtein(a, b);
    const maxLen = Math.max(a.length, b.length);
    let score = 1 - dist / maxLen;
    if (a.includes(b) || b.includes(a)) score = Math.max(score, 0.9);
    best = Math.max(best, score);
  }
  return best;
}

// A time penalty the race server (ACSM / Emperor) put on a result, in whole
// seconds. ACSM stores it as Go nanoseconds in Result[].PenaltyTime and folds
// it into the ORDER of Result[], never into TotalTime.
export function serverPenaltySecondsOf(r) {
  const ns = Number(r?.PenaltyTime) || 0;
  return ns > 0 ? Math.round(ns / 1e9) : 0;
}

// The finishing order on the road: Result[] with the server's time penalties
// taken back out. Only cars on the same lap, both with a real time and neither
// disqualified, are swapped, and only where one of the two carries a server
// penalty — so a file without server penalties keeps its order exactly, and a
// penalised car never jumps a car it was lapped by. Returns a Map from each
// Result[] entry to its 1-based road position.
export function roadPositions(results) {
  const order = results.map((r) => ({
    r,
    time: Number.isFinite(r.TotalTime) && r.TotalTime > 0 ? r.TotalTime : null,
    laps: r.NumLaps ?? null,
    pen: serverPenaltySecondsOf(r),
  }));
  const movable = (a, b) =>
    (a.pen > 0 || b.pen > 0) &&
    a.time != null &&
    b.time != null &&
    a.laps === b.laps &&
    !a.r.Disqualified &&
    !b.r.Disqualified;
  let swapped = true;
  while (swapped) {
    swapped = false;
    for (let j = 0; j + 1 < order.length; j++) {
      const a = order[j];
      const b = order[j + 1];
      if (movable(a, b) && b.time < a.time) {
        order[j] = b;
        order[j + 1] = a;
        swapped = true;
      }
    }
  }
  return new Map(order.map((o, i) => [o.r, i + 1]));
}

// Parse the AC JSON and return a structured, matchable result set.
// `drivers` = all registered drivers (with team) for fuzzy matching.
export function parseAcRaceJson(json, drivers) {
  if (!json || json.Type !== "RACE" || !Array.isArray(json.Result)) {
    throw new Error("Invalid AC race JSON: expected Type=RACE with Result[]");
  }

  // Pit stops recorded LIVE for this very session, when the recorder was
  // watching (lib/pitEventsStore.js): looked up by the same day+track identity
  // the archive uses, with the session timestamp picking the right running out
  // of a shared file. The lookup can never fail the import — worst case is
  // exactly the old behaviour (the sector heuristic).
  let pitStopsByGuid = null;
  // What the admin gets told about it. The lookup was silent for a month, and
  // silence is indistinguishable from "the recorder was never running on the
  // machine that imports" — which is what a whole evening of estimated stops
  // looked like from the outside. Now the review screen says which it was.
  let pitRecording = { status: "none" };
  try {
    const dayIso = json.Date ? String(json.Date).slice(0, 10) : null;
    const file = findPitFile({ dayIso, trackKey: pitTrackKey(json.TrackConfig, json.TrackName) });
    if (file) {
      pitStopsByGuid = loadPitStops(file, { aroundIso: json.Date ? String(json.Date) : null });
      pitRecording = { status: pitStopsByGuid ? "used" : "empty", file: basename(file) };
    }
    if (pitStopsByGuid) {
      // The identity is only day+track, and two servers can run the same
      // circuit on the same evening (multi-series). Before trusting a
      // recording as fact, demand that it is ABOUT these drivers: at least
      // half of the recorded guids must appear in this result file, counting
      // every alias the file lists (GuidsList — the same driver can connect
      // under more than one guid). A recording that fails the check is
      // dropped, and dropped loudly enough to find in the import log.
      const resultGuids = new Set();
      const aliasToPrimary = new Map();
      for (const c of json.Cars || []) {
        const primary = c?.Driver?.Guid;
        if (!primary) continue;
        resultGuids.add(String(primary));
        for (const alias of c.Driver.GuidsList || []) {
          resultGuids.add(String(alias));
          aliasToPrimary.set(String(alias), String(primary));
        }
      }
      let known = 0;
      for (const guid of pitStopsByGuid.keys()) if (resultGuids.has(String(guid))) known++;
      if (known < pitStopsByGuid.size / 2) {
        console.warn(
          `[import] ignoring pit recording ${file}: only ${known}/${pitStopsByGuid.size} recorded drivers appear in this result file`
        );
        pitRecording = { status: "mismatch", file: basename(file), known, recorded: pitStopsByGuid.size };
        pitStopsByGuid = null;
      } else {
        // Re-key aliases onto the primary guid the extractor works with.
        for (const [guid, rec] of [...pitStopsByGuid]) {
          const primary = aliasToPrimary.get(String(guid));
          if (primary && primary !== String(guid) && !pitStopsByGuid.has(primary)) {
            pitStopsByGuid.set(primary, rec);
            pitStopsByGuid.delete(guid);
          }
        }
      }
    }
  } catch {
    /* recording unreadable — heuristic it is */
    pitRecording = { status: "unreadable" };
  }
  if (pitStopsByGuid) {
    let stops = 0;
    for (const rec of pitStopsByGuid.values()) stops += Number(rec.totalPits) || 0;
    pitRecording = { ...pitRecording, drivers: pitStopsByGuid.size, stops };
  }

  // Full per-driver telemetry keyed by Steam GUID, attached to each entry below
  // so the admin import carries cleanliness/pace data through to the stored
  // result. safetyCarGuids lets the review UI flag and deprioritise the SC.
  const { byGuid, safetyCarGuids, suspectedSafetyCarGuids } = extractTelemetry(json, { pitStopsByGuid });
  const roadOf = roadPositions(json.Result);

  const entries = json.Result
    // AC includes spectators / non-finishers with 0 laps & huge time; we keep
    // everyone but expose NumLaps so the admin can DNS them if needed.
    .map((r, index) => {
      const suggestions = drivers
        .map((d) => ({ driver: d, score: similarity(r.DriverName, d) }))
        .sort((x, y) => y.score - x.score)
        .slice(0, 5)
        .map((s) => ({
          driverId: s.driver.id,
          name: s.driver.name,
          discordName: s.driver.discordName,
          teamId: s.driver.teamId,
          tier: s.driver.tier,
          score: Math.round(s.score * 100) / 100,
        }));

      const best = suggestions[0];
      const guid = r.DriverGuid ?? null;
      const isSafetyCar = guid != null && safetyCarGuids.has(guid);
      // Name matched the known-SC list but the car didn't. Almost always a
      // training session where the league's safety-car driver simply raced, so
      // the row stays fully usable — the flag only asks the admin to look.
      const maybeSafetyCar = guid != null && suspectedSafetyCarGuids.has(guid);
      // GUID-first suggestion: a Steam GUID that exactly matches a roster
      // driver's stored steamId is a certain identity (far more reliable than
      // the fuzzy display name), so it wins over any name score. Otherwise fall
      // back to the name similarity, unchanged. `matchedBy` lets the admin
      // review show whether a row was matched by Steam ID or by a name guess.
      const steamMatch = guid != null ? drivers.find((d) => d.steamId && d.steamId === guid) : null;
      let suggestedDriverId = null;
      let matchedBy = null;
      if (isSafetyCar) {
        // never auto-map the safety car
      } else if (steamMatch) {
        // A Steam GUID is a certain identity, so it settles a merely SUSPECTED
        // safety car too: this is the person, whatever car they were in.
        suggestedDriverId = steamMatch.id;
        matchedBy = "steam";
      } else if (maybeSafetyCar) {
        // Name-only evidence on both sides — a fuzzy name match against a
        // known-SC name is exactly the guess that shouldn't be made silently.
        // The admin picks from the list instead.
      } else if (best && best.score >= 0.55) {
        suggestedDriverId = best.driverId;
        matchedBy = "name";
      }
      // A shared car (driver swap): who else drove it, from the car's Steam
      // ids or a joined entry name ("Rikkoz, DanielJ"). Never for the SC.
      const co = isSafetyCar
        ? { coDriverId: null, coMatchedBy: null }
        : suggestCoDriver({ json, r, drivers, primaryId: suggestedDriverId, score: similarity });
      // Telemetry distilled from the whole file (laps + events), keyed by GUID.
      const tel = guid != null ? byGuid.get(guid) : null;
      return {
        position: index + 1,
        // Where the car crossed the line before the server's time penalty, and
        // that penalty in seconds. The import starts from the road order and
        // either keeps the server's seconds as a normal penalty or drops them.
        roadPosition: roadOf.get(r),
        serverPenaltySeconds: serverPenaltySecondsOf(r),
        acDriverName: r.DriverName,
        // Steam id — stable identity, used to attribute telemetry (and a far
        // more reliable key than the display name).
        driverGuid: guid,
        // The safety car shows up in Result[] as a normal entrant; flag it so
        // the admin review can dim it and never auto-map it to a real driver.
        isSafetyCar,
        // "Usually drives the safety car, but this car isn't one." Shown as a
        // question in the review; changes nothing else about the row.
        maybeSafetyCar,
        // Car-to-car contact incidents (0 when none; null when no Guid).
        contacts: tel ? tel.contacts : null,
        // Extra AC telemetry (null when the entry has no Guid / no laps).
        envContacts: tel ? tel.envContacts : null,
        cuts: tel ? tel.cuts : null,
        overtakes: tel ? tel.overtakes : null,
        lapsLed: tel ? tel.lapsLed : null,
        // A car two people shared (driver swap) has its laps split over two
        // Steam ids; the per-id count would show half a race. The car's own
        // lap count from the file is the distance it covered.
        laps:
          carGuidsOf(json, r).length > 1 && Number.isFinite(r.NumLaps)
            ? Math.max(r.NumLaps, tel?.laps ?? 0)
            : tel
              ? tel.laps
              : null,
        cleanLaps: tel ? tel.cleanLaps : null,
        consistencyMs: tel ? tel.consistencyMs : null,
        consistencyPct: tel ? tel.consistencyPct : null,
        // Tyre stints ([{tyre, laps}]) for the strategy expander on results.
        stints: tel ? tel.stints : null,
        gamePenalties: tel ? tel.gamePenalties : null,
        gamePenaltySeconds: tel ? tel.gamePenaltySeconds : null,
        carModel: r.CarModel,
        totalTime: r.TotalTime,
        // Total race time in ms — used to apply time penalties (re-sort the
        // field by race time + penalty seconds). null when AC has no valid time.
        totalTimeMs: Number.isFinite(r.TotalTime) && r.TotalTime > 0 ? r.TotalTime : null,
        bestLap: r.BestLap,
        numLaps: r.NumLaps ?? null,
        grid: Number.isFinite(r.GridPosition) ? r.GridPosition : null,
        disqualified: !!r.Disqualified,
        hasPenalty: !!r.HasPenalty,
        lapPenalty: r.LapPenalty ?? 0,
        // suggested mapping (auto-filled, admin can override). Steam GUID wins
        // over name; the safety car is never auto-mapped (see above).
        suggestedDriverId,
        // How the suggestion was made: "steam" (exact GUID), "name" (fuzzy) or
        // null (no confident match / safety car).
        matchedBy,
        suggestions,
        // The second driver of a shared car, when the file shows one.
        suggestedCoDriverId: co.coDriverId,
        coMatchedBy: co.coMatchedBy,
      };
    });

  return {
    type: json.Type,
    track: json.TrackName,
    date: json.Date ? new Date(json.Date) : null,
    eventName: json.EventName ?? null,
    entries,
    pitRecording,
  };
}

// Parse an AC QUALIFY result JSON into a matchable classification. Same
// GUID-first / fuzzy-name matching as the race parser, but the payload is much
// smaller: position + best lap is all a quali classification needs. Entries
// without a valid lap (garage sitters) sink to the bottom, unclassified.
export function parseAcQualiJson(json, drivers) {
  if (!json || json.Type !== "QUALIFY" || !Array.isArray(json.Result)) {
    throw new Error("Invalid AC qualifying JSON: expected Type=QUALIFY with Result[]");
  }

  const MAX_LAP_MS = 1_800_000; // AC stores a huge sentinel for "no lap set"
  const lapOf = (r) => (Number.isFinite(r.BestLap) && r.BestLap > 0 && r.BestLap <= MAX_LAP_MS ? r.BestLap : null);

  const entries = json.Result
    .map((r) => {
      const guid = r.DriverGuid ?? null;
      const steamMatch = guid != null ? drivers.find((d) => d.steamId && d.steamId === guid) : null;
      const suggestions = drivers
        .map((d) => ({ driver: d, score: similarity(r.DriverName, d) }))
        .sort((x, y) => y.score - x.score)
        .slice(0, 5)
        .map((s) => ({
          driverId: s.driver.id,
          name: s.driver.name,
          score: Math.round(s.score * 100) / 100,
        }));
      const best = suggestions[0];
      let suggestedDriverId = null;
      let matchedBy = null;
      if (steamMatch) {
        suggestedDriverId = steamMatch.id;
        matchedBy = "steam";
      } else if (best && best.score >= 0.55) {
        suggestedDriverId = best.driverId;
        matchedBy = "name";
      }
      return {
        acDriverName: r.DriverName,
        driverGuid: guid,
        bestLapMs: lapOf(r),
        carModel: r.CarModel ?? null,
        suggestedDriverId,
        matchedBy,
        suggestions,
      };
    })
    // Classify by best lap (laps first, fastest on pole), garage sitters last
    // in file order. AC files are usually pre-sorted, but don't rely on it.
    .sort((a, b) => {
      if (a.bestLapMs != null && b.bestLapMs != null) return a.bestLapMs - b.bestLapMs;
      if (a.bestLapMs != null || b.bestLapMs != null) return a.bestLapMs != null ? -1 : 1;
      return 0;
    })
    .map((e, i) => ({ ...e, position: i + 1 }));

  return {
    type: json.Type,
    track: json.TrackName,
    date: json.Date ? new Date(json.Date) : null,
    eventName: json.EventName ?? null,
    entries,
  };
}

export { levenshtein, similarity, normalize };
