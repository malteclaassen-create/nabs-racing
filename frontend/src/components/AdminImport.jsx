import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api/client.js";
import { useApi } from "../hooks/useApi.js";
import { useSharedRound } from "../hooks/useSharedRound.js";
import { latestPastRace } from "../utils/sharedRound.js";
import { useSeason } from "../context/SeasonContext.jsx";
import { Notice, CardHead, Field } from "./ui.jsx";
import RacePreview from "./RacePreview.jsx";
import { useAsk } from "./overlay.jsx";
import { canonicalTrack } from "../data/circuits.js";
import { fmtTimeCell } from "../utils/raceDuration.js";
import { fmtStamp, fmtStampTime } from "../utils/format.js";
import { pickNightSession, sessionOfFile, leaderLapsOf } from "../utils/sprintWeekend.mjs";

const STATUSES = ["FINISHED", "DNS", "DNF", "DSQ"];

// True when the race server disqualified every car of a file with more than
// one. That is a server rule misfiring (a mandatory stop on a race nobody
// stops in), never a real verdict, so the import does not carry it over.
function serverDsqEveryone(rows) {
  return rows.length > 1 && rows.every((r) => r.serverDsq);
}

// The round is picked FIRST and everything below is scoped to it. This value
// stands for the one case the calendar can't answer: a round that was raced but
// never entered, which is created on the fly from a typed number.
const NEW_ROUND = "new";

// How far from a round's stored date a server session may sit and still be
// taken for that round's session. Wide enough for a date stored as a bare day
// in either timezone and a race that rolls past midnight, tight enough that
// last season's visit to the same circuit can never be mistaken for this one.
const BEFORE_MS = 12 * 3600 * 1000;
const AFTER_MS = 30 * 3600 * 1000;

// With the time of day: a sprint weekend puts two sessions of the same
// circuit on the same date, and without the clock the list showed them as
// two identical lines.
function fmtRemote(r) {
  const d = r.date ? new Date(r.date) : null;
  const when = d
    ? fmtStampTime(d)
    : r.sessionId || r.id;
  return `${when} · ${r.trackShort || r.track || r.type}${r.serverName ? ` · ${r.serverName}` : ""}`;
}

// "Round 9 · Spa · 12 Aug 2026" — how a race of this season reads in a picker.
function raceLabel(r) {
  const kind = r.number != null ? `Round ${r.number}` : r.type === "TRAINING" ? "Training" : "Event";
  return `${kind} · ${r.track}${r.date ? ` · ${fmtStamp(r.date)}` : ""}`;
}

// What the picker says about a race without the admin having to open it.
function raceState(r, division2 = false) {
  const main = !r.resultCount ? "nothing imported yet" : r.hasQuali ? "race + qualifying" : "race only, no qualifying";
  // A season with Division 2 has a second race per round: say whether it is in.
  if (!division2 || r.number == null) return main;
  return `${main} · Division 2 ${r.division2RaceId ? "in" : "not yet"}`;
}

// Does `name` contain `token` as a whole word? The guard that lets a three
// letter circuit be looked for at all: "Spa" is in "Spa 2022" and in
// "Circuit de Spa-Francorchamps", but not in "Spain".
function wordHit(name, token) {
  if (!name || !token) return false;
  const t = String(token).replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${t}([^a-z0-9]|$)`, "i").test(String(name));
}

// Is this server session run at the round's circuit? The calendar names a
// circuit the way people do ("Hockenheim"); the server names it the way the
// MOD does ("NABS Hockenheim 2026", "Spa 2022", "Hockenheim - GP - LFM"). So:
// resolve both and compare, and failing that look for the round's circuit as a
// whole word inside the session's name.
function sameCircuit(session, track) {
  if (!track) return false;
  const name = session.trackShort || session.track || "";
  const canon = canonicalTrack(track);
  return canonicalTrack(name) === canon || wordHit(name, canon) || wordHit(name, track);
}

// The server sessions of a round's race night at its circuit, newest first.
// Empty when the round has no date to compare against — guessing from the
// circuit alone would happily hand back the same race from a previous season.
function nightSessions(sessions, track, dateIso) {
  if (!track || !dateIso) return [];
  const ts = new Date(dateIso).getTime();
  if (!Number.isFinite(ts)) return [];
  return (sessions || [])
    .filter((s) => s.ts != null && s.ts > ts - BEFORE_MS && s.ts < ts + AFTER_MS && sameCircuit(s, track))
    .sort((a, b) => b.ts - a.ts);
}

// The server session that belongs to a round: same circuit, on the round's
// race night. Several the same evening (a practice race before the real one)
// resolve to the last, which is how a race night runs — except on a sprint
// weekend, where the last one is the SPRINT and the feature is the race before
// it (utils/sprintWeekend.mjs). Taking the last for both handed the feature
// import the sprint's file, and with it the sprint's contacts under the
// feature's reports.
function sessionForRace(sessions, track, dateIso, { sprintWeekend = false, session = "RACE" } = {}) {
  return pickNightSession(nightSessions(sessions, track, dateIso), { sprintWeekend, session });
}

// A select of server sessions with the picked round's circuit lifted to the
// top. Same list either way, just ordered so the right one isn't hunted for.
function SessionOptions({ sessions, track }) {
  if (!track) {
    return sessions.map((s) => (
      <option key={s.id} value={s.id}>
        {fmtRemote(s)}
      </option>
    ));
  }
  const here = sessions.filter((s) => sameCircuit(s, track));
  const rest = sessions.filter((s) => !sameCircuit(s, track));
  return (
    <>
      {here.length > 0 && (
        <optgroup label={`At ${track}`}>
          {here.map((s) => (
            <option key={s.id} value={s.id}>
              {fmtRemote(s)}
            </option>
          ))}
        </optgroup>
      )}
      {rest.length > 0 && (
        <optgroup label="Other sessions">
          {rest.map((s) => (
            <option key={s.id} value={s.id}>
              {fmtRemote(s)}
            </option>
          ))}
        </optgroup>
      )}
    </>
  );
}

// The round's raw result files as the server holds them: one line per file
// with the race it contains (by its distance and date) and whether it is the
// one the reports and the Cockpit read. A stale file from an earlier import
// under another spelling of the circuit shows up here as "replaced", and the
// next import of that race sweeps it away.
function ArchiveFiles({ files, error, sprintWeekend }) {
  if (error) return <p className="text-sm text-warn">The result files of this round could not be listed: {error}</p>;
  if (!files.length) {
    return (
      <p className="text-sm text-light">
        No raw result file on record for this round yet. The reports' contact lists and the Cockpit's lap charts
        come from that file, so they stay empty until the race is imported from the server or from a file.
      </p>
    );
  }
  return (
    <div className="rounded-lg border border-border bg-surface2/40 p-3 text-sm">
      <div className="font-display text-xs font-bold uppercase tracking-tight text-medium">
        Result files on record for this round
      </div>
      <ul className="mt-1.5 space-y-1">
        {files.map((f) => (
          <li key={f.name} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className={`pill ${f.sprint ? "bg-sky-500/15 text-link" : "bg-surface2 text-light"}`}>
              {f.sprint ? "sprint" : sprintWeekend ? "feature race" : "race"}
            </span>
            <span className="font-mono text-xs text-medium">{f.name}</span>
            {f.readable ? (
              <span className="text-light">
                {f.leaderLaps} laps · {f.drivers} drivers{f.date ? ` · ${fmtStampTime(f.date)}` : ""}
                {f.track ? ` · ${f.track}` : ""}
              </span>
            ) : (
              <span className="text-warn">unreadable</span>
            )}
            {f.inUse ? (
              <span className="pill bg-emerald-500/15 text-ok">read by the reports</span>
            ) : (
              <span className="pill bg-amber-500/15 text-warn">replaced · swept on the next import</span>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-xs text-light">
        The reports offer a driver the contacts of the file marked as read; the lap count says which race a file
        really is. If the feature race's file has the sprint's lap count, the two were imported the wrong way
        round — import them again.
      </p>
    </div>
  );
}

// What a round has and what it still needs, as a bar and a short list: one
// line per thing the import page can add to it (each race of the night, the
// qualifying), ticked when it is stored. A line with `onSelect` is a race the
// page can be pointed at (Division 1's or Division 2's); the one being
// imported now is marked. This is the page's answer to "what is already in?",
// which the admin used to read out of three paragraphs.
function RoundProgress({ items, disabled = false }) {
  const done = items.filter((it) => it.done).length;
  const selectable = items.some((it) => it.onSelect);
  return (
    <div className="max-w-xl space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-medium">
          What this round has
        </span>
        <span className="shrink-0 font-mono text-[11px] font-bold uppercase tracking-wider text-light">
          {done} of {items.length} in
        </span>
      </div>
      <div
        className="flex gap-1"
        role="progressbar"
        aria-label="Imported for this round"
        aria-valuemin={0}
        aria-valuemax={items.length}
        aria-valuenow={done}
      >
        {items.map((it) => (
          <span key={it.key} className={`h-1.5 flex-1 rounded-full ${it.done ? "bg-emerald-500" : "bg-surface2"}`} />
        ))}
      </div>
      <ul className="space-y-1.5">
        {items.map((it) => {
          const body = (
            <>
              <span
                aria-hidden="true"
                className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold ${
                  it.done ? "bg-emerald-500 text-white" : "border border-light/50 text-transparent"
                }`}
              >
                ✓
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-dark">{it.label}</span>
                <span className="block text-xs text-light">{it.detail}</span>
              </span>
              {it.selected && <span className="pill shrink-0 bg-brand/25 text-dark">importing now</span>}
            </>
          );
          // A race the page can be pointed at is a framed button; a line that
          // only reports (the qualifying) has no frame, so it does not look
          // like something to press.
          const row = "flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left";
          const frame = `${row} ${it.selected ? "border-brand bg-brand/10" : "border-border"}`;
          return (
            <li key={it.key}>
              {it.onSelect ? (
                <button
                  type="button"
                  className={`${frame} transition hover:border-brand disabled:opacity-60`}
                  aria-pressed={!!it.selected}
                  onClick={it.onSelect}
                  disabled={disabled}
                >
                  {body}
                </button>
              ) : (
                <div className={`${row} border-transparent`}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
      {selectable && <p className="text-xs text-light">Choose Division 1 or Division 2 to import that race.</p>}
    </div>
  );
}

// "Rikkoz, DanielJ" -> ["Rikkoz", "DanielJ"]: the way a server writes the
// entry name of a car that two people shared. Same separators as the
// backend's splitSharedName (lib/coDrivers.js).
function sharedNameParts(name) {
  return String(name || "")
    .split(/\s*[,;/&+]\s*|\s+and\s+/i)
    .map((p) => p.trim())
    .filter(Boolean);
}

// The second driver of a shared car (driver swap endurance race). Closed it is
// one small link; open it is a second driver list under the first. A joined
// entry name the list has nobody for can be created from its own part.
function CoDriverPicker({ row: r, drivers, busy, creating, onChange, onCreate, ownName }) {
  if (!r.showCo) {
    return (
      <button
        type="button"
        className="transition mt-1 block text-xs font-semibold text-link hover:underline"
        title="Two people shared this car (driver swap). Both get the result."
        onClick={() => onChange({ showCo: true })}
      >
        + Second driver
      </button>
    );
  }
  // The part of a joined name that is not the first driver's: offered for
  // "create" when the list has nobody for it.
  const own = String(ownName || "").trim().toLowerCase();
  const parts = sharedNameParts(r.acDriverName);
  const missing = parts.length > 1 ? parts.find((p) => p.toLowerCase() !== own) || null : null;
  return (
    <div className="mt-2 border-l-2 border-border pl-2">
      <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-light">Co-driver</div>
      <div className="flex items-center gap-2">
        <select
          aria-label={`Co-driver for ${r.acDriverName}`}
          className="input py-1"
          value={r.coDriverId}
          onChange={(e) => onChange({ coDriverId: e.target.value, coMatchedBy: null })}
        >
          <option value="">Nobody (drove alone)</option>
          {drivers
            .filter((d) => d.id !== r.driverId)
            .map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.team.name})
              </option>
            ))}
        </select>
        <button
          type="button"
          className="transition text-xs text-light hover:text-dark"
          title="No second driver for this car"
          aria-label="Remove the co-driver"
          onClick={() => onChange({ coDriverId: "", coMatchedBy: null, showCo: false })}
        >
          ✕
        </button>
      </div>
      {r.coDriverId && r.coMatchedBy === "steam" && (
        <div className="mt-1 font-mono text-[10px] uppercase tracking-wider text-ok" title="Their Steam ID drove this car.">
          ✓ matched by Steam ID
        </div>
      )}
      {!r.coDriverId && missing && (
        <button
          type="button"
          className="transition mt-1 block text-xs font-semibold text-link hover:underline disabled:opacity-50"
          disabled={busy}
          title="Creates them as a new driver in the reserve pool and puts them in this car."
          onClick={() => onCreate(missing)}
        >
          {creating ? "Creating…" : `+ Create "${missing}" as new driver`}
        </button>
      )}
    </div>
  );
}

export default function AdminImport({ onCommitted }) {
  const ask = useAsk();
  const { current: currentSeason } = useSeason();
  const { data: teams, reload: reloadTeams } = useApi(useCallback(() => api.teams(), []));
  const remote = useApi(useCallback(() => api.remoteResults("RACE"), []));
  // QUALIFY sessions on the server — for the auto-found qualifying row below.
  const remoteQuali = useApi(useCallback(() => api.remoteResults("QUALIFY"), []));
  const seasonRaces = useApi(useCallback(() => api.races(currentSeason?.number), [currentSeason?.number]));
  const drivers = useMemo(
    () => (teams || []).flatMap((t) => t.drivers.map((d) => ({ ...d, team: t }))),
    [teams]
  );
  const driverById = useMemo(() => new Map(drivers.map((d) => [d.id, d])), [drivers]);

  const [parsed, setParsed] = useState(null);
  const [rows, setRows] = useState([]);
  // Driver swap: two people per car (an endurance race). Off, the table has
  // no co-driver fields at all and nothing of the kind is saved. Each file
  // starts it the way the file looks: on when it shows shared cars.
  const [swapMode, setSwapMode] = useState(false);
  const [meta, setMeta] = useState({ track: "", date: "" });
  // The series' rule for the race server's own time penalties: KEEP fills
  // them into the penalty column, OWN leaves the column to the stewards. The
  // table always starts from the road order, so the two differ only there.
  const serverPenalties = useApi(useCallback(() => api.getImportServerPenalties(), [currentSeason?.number]));
  const [penaltyMode, setPenaltyMode] = useState("KEEP");
  const [penaltyModeError, setPenaltyModeError] = useState(null);
  // Swap only the server's share of each penalty; seconds a steward typed on
  // top stay where they are.
  function applyPenaltyMode(next) {
    if (next === penaltyMode) return false;
    const prev = penaltyMode;
    setRows((rs) => {
      const everyoneDsq = serverDsqEveryone(rs);
      return rs.map((r) => {
        let out = r;
        // The server's disqualifications follow the same switch as its
        // seconds. A file where it disqualified every car never brings them.
        if (r.serverDsq && !everyoneDsq) {
          if (next === "OWN" && r.status === "DSQ") out = { ...out, status: "FINISHED" };
          if (next === "KEEP" && r.status === "FINISHED") out = { ...out, status: "DSQ" };
        }
        const server = r.serverPenaltySeconds || 0;
        if (!server) return out;
        const own = Math.max(0, (Number(r.penaltySeconds) || 0) - (prev === "KEEP" ? server : 0));
        return { ...out, penaltySeconds: own + (next === "KEEP" ? server : 0) };
      });
    });
    setPenaltyMode(next);
    return true;
  }
  // The stored setting can answer after a file is already on the table.
  const storedPenaltyMode = serverPenalties.data?.mode;
  useEffect(() => {
    if (storedPenaltyMode) applyPenaltyMode(storedPenaltyMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedPenaltyMode]);
  async function changePenaltyMode(next) {
    if (!applyPenaltyMode(next)) return;
    setPenaltyModeError(null);
    try {
      await api.setImportServerPenalties(next);
    } catch (err) {
      setPenaltyModeError(`Applied to this import, but not saved as the series setting: ${err.message}`);
    }
  }

  // The race this import is for. Chosen before any file is touched,
  // because it decides everything else on this page: which server session is
  // the right one, whether a result is being added or replaced, and whether
  // attaching a qualifying is even possible yet. It also removes the old
  // "save as / round number" pair at the bottom, which asked the same question
  // a second time, after the work.
  //
  // It opens on the round the other race-weekend tabs were last on (the To do
  // card's Import button sets that too), or else on the latest race whose date
  // has passed: the import is for the night that has just been run.
  const [targetRaceId, pickTargetRace] = useSharedRound(
    seasonRaces.data ? seasonRaces.data.map((r) => r.id) : null,
    latestPastRace(seasonRaces.data)?.id
  );
  const setTargetRaceId = (id) => pickTargetRace(id, id === NEW_ROUND ? "" : id);
  const [newRoundNumber, setNewRoundNumber] = useState("");
  // Which race of a sprint+feature weekend this file is. Only asked when the
  // chosen event actually runs the format; everyone else never sees it.
  const [targetSession, setTargetSession] = useState("RACE");
  // How a sprint weekend is imported. BOTH walks the admin through the two
  // races in turn — the feature race, then the sprint, each from its own
  // server session picked beside the other — so the second half is never
  // forgotten and never filed as the first. ONE imports whichever race the
  // dropdown says, for the night when only one of them needs redoing.
  const [weekendMode, setWeekendMode] = useState("BOTH");
  // Where the two-race walk is: which race the table on the page belongs to.
  // Null outside the walk.
  const [weekendStep, setWeekendStep] = useState(null); // "FEATURE" | "SPRINT" | null
  const [sprintRemoteId, setSprintRemoteId] = useState("");
  const [sprintRemoteAuto, setSprintRemoteAuto] = useState(false);
  // The raw result files on record for the picked round, so the admin can see
  // what the reports and the Cockpit are reading for it — the answer to "the
  // site says I had no contact in that race" is in this list.
  const [archive, setArchive] = useState({ raceId: null, files: null, error: null });
  const loadArchive = useCallback((raceId) => {
    if (!raceId || raceId === NEW_ROUND) {
      setArchive({ raceId: null, files: null, error: null });
      return;
    }
    api
      .adminRaceArchive(raceId)
      .then((d) => setArchive({ raceId, files: d.files || [], error: null }))
      .catch((e) => setArchive({ raceId, files: [], error: e.message }));
  }, []);
  useEffect(() => {
    loadArchive(targetRaceId);
  }, [targetRaceId, loadArchive]);
  const targetRace = useMemo(
    () => (seasonRaces.data || []).find((r) => r.id === targetRaceId) || null,
    [seasonRaces.data, targetRaceId]
  );
  const hasTarget = targetRaceId === NEW_ROUND ? Number(newRoundNumber) > 0 : !!targetRace;
  const champRaces = (seasonRaces.data || []).filter(
    (r) => (r.type || (r.isSpecialEvent ? "SPECIAL" : "CHAMPIONSHIP")) === "CHAMPIONSHIP"
  );
  const otherRaces = (seasonRaces.data || []).filter(
    (r) => (r.type || (r.isSpecialEvent ? "SPECIAL" : "CHAMPIONSHIP")) !== "CHAMPIONSHIP"
  );
  // Division 2 (a season can run a second field on the second server, at the
  // same time as the main race): which of the two races this file is. Only
  // asked for a championship round of a season that runs it.
  const [targetDivision, setTargetDivision] = useState(1);
  // Which race server each division runs on: the series' own is Division 1's,
  // the other one Division 2's (GET /live/servers). Used to find each
  // division's session on the server by itself.
  const liveServers = useApi(useCallback(() => api.liveServers(), []));
  const mainServer = liveServers.data?.defaultKey || null;
  const div2Server = liveServers.data?.division2Key || null;
  // After Division 1's race is saved: offer Division 2's straight away.
  const [div2Next, setDiv2Next] = useState(null); // { roundNumber } | null
  const offersDivision2 =
    !!currentSeason?.division2 &&
    !!targetRace &&
    (targetRace.type || (targetRace.isSpecialEvent ? "SPECIAL" : "CHAMPIONSHIP")) === "CHAMPIONSHIP";
  const asDivision2 = offersDivision2 && targetDivision === 2;
  // Division 2 runs no sprint: its file is always the one race of its night.
  const isSprintWeekend = targetRace?.raceFormat === "SPRINT_FEATURE" && !asDivision2;
  const importBoth = isSprintWeekend && weekendMode === "BOTH";
  const asSprint = isSprintWeekend && targetSession === "SPRINT";
  // Where the result goes on save, in the shape the commit endpoint wants. On
  // a sprint weekend the session rides along: SPRINT lands on the event's
  // hidden sprint row (the backend creates it), RACE is the feature as ever.
  // The live preview reads the same session, so a sprint is previewed as the
  // round's second classification rather than in place of the feature.
  const targetBody = targetRace
    ? { raceId: targetRace.id, ...(asDivision2 ? { session: "DIV2" } : asSprint ? { session: "SPRINT" } : {}) }
    : { number: Number(newRoundNumber) };

  const [remoteId, setRemoteId] = useState("");
  const [remoteAuto, setRemoteAuto] = useState(false);
  const [remoteQuery, setRemoteQuery] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  // Optional qualifying JSON riding along with the race import: uploaded to the
  // committed race right after the results save (auto-matched, no review step).
  const [qualiFile, setQualiFile] = useState(null);
  // Standalone quali attach, for a race whose result is already stored.
  const [qualiBusy, setQualiBusy] = useState(false);
  const [qualiNote, setQualiNote] = useState(null);

  // A season with Division 2 races on both servers the same night: each
  // division's session is looked for on its own server only, or Division 2's
  // import would happily pick Division 1's race of the same circuit.
  function sessionsOfDivision(list, div2) {
    const key = div2 ? div2Server : mainServer;
    if (!offersDivision2 || !key) return list;
    return (list || []).filter((x) => !x.server || x.server === key);
  }

  // Division 1 is saved, Division 2 is next: switch over and load its race
  // from the second server when it is there, so the second half of the round
  // is one more check and save, not a hunt for the right file.
  async function continueWithDivision2() {
    setDiv2Next(null);
    setTargetDivision(2);
    setDone(null);
    const night = nightSessions(sessionsOfDivision(remote.data?.results, true), targetTrack, targetDate);
    const pick = pickNightSession(night, { sprintWeekend: false, session: "RACE" });
    if (pick) {
      setRemoteId(pick.id);
      setRemoteAuto(true);
      await loadRemote(pick.id, null);
    } else {
      setRemoteId("");
      setRemoteAuto(false);
      setDone("Division 2 is selected. No Division 2 race was found on the second server for this night: pick it in the list below or upload its file.");
    }
  }

  // Which race of the round the page imports: Division 1's or Division 2's.
  // The table on the page belongs to the race it was loaded for, so switching
  // clears it, and a sprint weekend's walk starts over.
  function chooseDivision(d) {
    if (d === targetDivision) return;
    setTargetDivision(d);
    setDiv2Next(null);
    setDone(null);
    setError(null);
    setParsed(null);
    setRows([]);
    setWeekendStep(null);
    setTargetSession("RACE");
  }

  // Picking the round pre-selects its session on the race server: same circuit,
  // same race night. Keyed on the plain values rather than the race object so a
  // background refresh of the calendar doesn't quietly re-pick.
  const targetTrack = targetRace?.track || "";
  const targetDate = targetRace?.date ? String(targetRace.date) : "";
  useEffect(() => {
    // Mid-walk the sessions were settled when it began; a calendar refresh
    // after the feature's save must not re-pick them under the sprint.
    if (weekendStep) return;
    const night = nightSessions(sessionsOfDivision(remote.data?.results, asDivision2), targetTrack, targetDate);
    const pick = pickNightSession(night, {
      sprintWeekend: isSprintWeekend,
      session: importBoth ? "RACE" : targetSession,
    });
    setRemoteId(pick?.id || "");
    setRemoteAuto(!!pick);
    // The weekend's second session, for the walk. Never the same session
    // twice: a night with one session so far has run one race, and offering
    // it as both would import it as both.
    const second = importBoth ? pickNightSession(night, { sprintWeekend: true, session: "SPRINT" }) : null;
    const sprintPick = second && second.id !== pick?.id ? second : null;
    setSprintRemoteId(sprintPick?.id || "");
    setSprintRemoteAuto(!!sprintPick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetTrack, targetDate, remote.data, isSprintWeekend, targetSession, importBoth, weekendStep, asDivision2, mainServer, div2Server, offersDivision2]);

  // The standalone attach's server pick, same idea. Here a circuit-only match
  // is an acceptable fallback for dateless archive rounds: a wrong qualifying
  // is one re-upload away from being replaced, unlike a wrong race result.
  const [qualiAttachRemoteId, setQualiAttachRemoteId] = useState("");
  const [qualiAttachAuto, setQualiAttachAuto] = useState(false);
  useEffect(() => {
    if (!targetTrack) {
      setQualiAttachRemoteId("");
      setQualiAttachAuto(false);
      return;
    }
    // A round's own qualifying is Division 1's (the round row holds it): with
    // Division 2 running, only the main server's sessions are looked at.
    const list = sessionsOfDivision(remoteQuali.data?.results || [], false);
    const pick =
      sessionForRace(list, targetTrack, targetDate) ||
      (targetDate
        ? null
        : list.filter((q) => sameCircuit(q, targetTrack)).sort((a, b) => (b.ts || 0) - (a.ts || 0))[0]) ||
      null;
    setQualiAttachRemoteId(pick?.id || "");
    setQualiAttachAuto(!!pick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetTrack, targetDate, remoteQuali.data, mainServer, offersDivision2]);

  async function attachRemoteQuali() {
    if (!targetRace || !qualiAttachRemoteId) return;
    setQualiNote(null);
    setQualiBusy(true);
    try {
      setQualiNote({ kind: "success", text: qualiSummary(await api.importRemoteQuali(targetRace.id, qualiAttachRemoteId)) });
      seasonRaces.reload();
    } catch (err) {
      setQualiNote({ kind: "error", text: err.message });
    } finally {
      setQualiBusy(false);
    }
  }

  // One line summarising what a quali upload did, reused by both paths.
  const qualiSummary = (res) =>
    `Qualifying saved (${res.matched}/${res.entries} matched${
      res.unmatched?.length ? `; unmatched: ${res.unmatched.join(", ")}` : ""
    }).`;

  // Remote qualifying, auto-found: picking a race on the server looks for the
  // QUALIFY session of the same event — same circuit, and the closest session
  // in the 6 hours before the race started (quali runs right before the race
  // on race night). The admin can always override or clear the pick. When one
  // is found it rides along on save, and the review form below drops its own
  // qualifying upload: the session is already accounted for.
  const [qualiRemoteId, setQualiRemoteId] = useState("");
  const [qualiAuto, setQualiAuto] = useState(false);
  useEffect(() => {
    const race = (remote.data?.results || []).find((r) => r.id === remoteId);
    if (!race) {
      setQualiRemoteId("");
      setQualiAuto(false);
      return;
    }
    const cands = (remoteQuali.data?.results || [])
      .filter(
        (q) =>
          q.server === race.server &&
          q.trackShort === race.trackShort &&
          q.ts != null &&
          race.ts != null &&
          q.ts <= race.ts &&
          race.ts - q.ts < 6 * 3600 * 1000
      )
      .sort((a, b) => b.ts - a.ts);
    setQualiRemoteId(cands[0]?.id || "");
    setQualiAuto(!!cands[0]);
  }, [remoteId, remote.data, remoteQuali.data]);

  // The picked qualifying session, spelled out where the upload used to be.
  const pickedQuali = (remoteQuali.data?.results || []).find((q) => q.id === qualiRemoteId) || null;

  // What the pit-stop recording did for this file, in one line. "used" is
  // the only good answer: every other one means the tyre strategies below
  // are ESTIMATED from sector times, which is exactly the state the league
  // kept catching after the fact. Saying so here, before the save, is the
  // point.
  function pitRecordingNote(rec) {
    if (!rec) return null;
    if (rec.status === "used") {
      return {
        kind: "success",
        text: `Pit stops come from the live recording: ${rec.drivers} drivers, ${rec.stops} stops (${rec.file}).`,
      };
    }
    if (rec.status === "mismatch") {
      return {
        kind: "warn",
        text: `A live pit recording exists for this day and track (${rec.file}) but only ${rec.known} of its ${rec.recorded} drivers are in this file, so it was not used. Pit stops are estimated from sector times.`,
      };
    }
    if (rec.status === "empty" || rec.status === "unreadable") {
      return {
        kind: "warn",
        text: `The live pit recording for this session could not be read${rec.file ? ` (${rec.file})` : ""}. Pit stops are estimated from sector times.`,
      };
    }
    return {
      kind: "warn",
      text: "No live pit recording for this session on this server. Pit stops are estimated from sector times; check the tyre strategies before you save.",
    };
  }
  const pitNote = pitRecordingNote(parsed?.pitRecording);

  // Which race of a sprint weekend the loaded FILE is, read off its distance
  // (utils/sprintWeekend.mjs): the sprint's leader ran the sprint's laps, the
  // feature's the feature's. Null on an ordinary round, or when the file
  // matches neither distance.
  const fileSession = useMemo(() => {
    if (!isSprintWeekend || !parsed) return null;
    return sessionOfFile({
      leaderLaps: leaderLapsOf(parsed.entries),
      raceLaps: targetRace?.raceLaps,
      sprintLaps: targetRace?.sprintLaps,
    });
  }, [isSprintWeekend, parsed, targetRace?.raceLaps, targetRace?.sprintLaps]);
  // The file says one race and the page is set to the other. The page follows
  // the file when it is loaded (below); this catches the admin switching it
  // back by hand, and a file loaded before the session was known.
  const sessionMismatch = fileSession != null && fileSession !== targetSession;
  // A file that is neither race by its distance: a restart that was abandoned,
  // a session picked from the wrong night. Not a decision, a look.
  const fileLaps = parsed ? leaderLapsOf(parsed.entries) : null;
  const oddDistance =
    isSprintWeekend &&
    parsed &&
    fileSession == null &&
    Number(targetRace?.raceLaps) > 0 &&
    Number(targetRace?.sprintLaps) > 0 &&
    fileLaps != null;

  // Shared: turn a parsed AC result (from upload or server) into the review form.
  // `step` is the race of the two-race walk the file was loaded as, when it was.
  function applyParsed(res, { step = null } = {}) {
    setParsed(res);
    // On a sprint weekend the file itself says which race it is, by its
    // distance, and that beats whatever the dropdown happened to be set to:
    // the sprint was imported as the feature more than once with nothing on
    // the page to say so.
    // In the two-race walk the step says which race this is and a file that
    // disagrees is a swapped pair of sessions, which the warning below offers
    // to swap back — the page does not quietly file it as the other race.
    if (isSprintWeekend && !step) {
      const detected = sessionOfFile({
        leaderLaps: leaderLapsOf(res.entries),
        raceLaps: targetRace?.raceLaps,
        sprintLaps: targetRace?.sprintLaps,
      });
      if (detected) setTargetSession(detected);
    }
    const trackName = canonicalTrack(res.track) || "";
    setMeta({
      track: trackName,
      date: res.date ? String(res.date).slice(0, 10) : "",
    });
    // Driver Market: pre-fill the "team this race" column for reserves who were
    // picked to sub. The target round's own takeovers win outright (the feature
    // and the sprint alike); without a round, prefer takeovers whose race
    // matches this file's track, then all confirmed takeovers (the admin still
    // confirms against who actually drove).
    const takeovers = res.seatTakeovers || [];
    const ofRound = targetRace ? takeovers.filter((t) => t.raceId === targetRace.id) : [];
    const matching = takeovers.filter((t) => t.track && t.track === trackName);
    const pool = ofRound.length ? ofRound : matching.length ? matching : takeovers;
    const takeoverByDriver = new Map(pool.map((t) => [t.reserveDriverId, t]));
    // A fresh file is a fresh table: an acknowledgement earned on the previous
    // one must not carry over and let this one save on a single press.
    setSkipsAcknowledged(false);
    setSwapMode(
      res.entries.some((en) => !!en.suggestedCoDriverId || sharedNameParts(en.acDriverName).length > 1)
    );
    // A race server with a mandatory pit stop rule disqualifies every car that
    // never changed tyres, and on a one-compound race that is the whole field
    // (Sunday series, 2026-12-13). A DSQ for everyone is a rule that misfired,
    // not a stewarding decision, so those rows start as finished.
    const everyoneDsq = serverDsqEveryone(res.entries.map((en) => ({ serverDsq: !!en.disqualified })));
    setRows(
      res.entries.map((en) => {
        const driverId = en.suggestedDriverId || "";
        const takeover = driverId ? takeoverByDriver.get(driverId) : null;
        return {
          acDriverName: en.acDriverName,
          // A shared car (driver swap): the second driver, when the file
          // shows one ("Rikkoz, DanielJ", or a second Steam id on the car).
          // The picker opens on its own for a joined name, else on request.
          coDriverId: en.suggestedCoDriverId || "",
          coMatchedBy: en.coMatchedBy ?? null,
          showCo: !!en.suggestedCoDriverId || sharedNameParts(en.acDriverName).length > 1,
          // Road order: the race server's time penalties are taken back out
          // of the file's order and, when the series keeps them, re-added as
          // normal seconds in the penalty column below.
          position: en.roadPosition ?? en.position,
          driverId,
          status: en.disqualified && !everyoneDsq && penaltyMode === "KEEP" ? "DSQ" : "FINISHED",
          serverDsq: !!en.disqualified,
          subForTeamId: takeover ? takeover.teamId : "",
          marketFor: takeover ? takeover.forName : null,
          serverPenaltySeconds: en.serverPenaltySeconds || 0,
          penaltySeconds: penaltyMode === "KEEP" ? en.serverPenaltySeconds || 0 : 0,
          bestLapMs: en.bestLap || null,
          grid: en.grid ?? null,
          totalTimeMs: en.totalTimeMs ?? null,
          // The safety car appears in the result file as a normal entrant; the
          // backend flags it so we can dim it and leave it unmapped.
          isSafetyCar: !!en.isSafetyCar,
          // Drives the safety car most weekends, but not in this car. The row
          // behaves like any other; the badge just says why it wasn't guessed.
          maybeSafetyCar: !!en.maybeSafetyCar,
          // Steam GUID (SteamID64) and how the suggestion was made ("steam" =
          // exact GUID, "name" = fuzzy). The GUID is forwarded on commit so the
          // backend can capture it onto the driver for future auto-matching.
          driverGuid: en.driverGuid ?? null,
          matchedBy: en.matchedBy ?? null,
          // Telemetry parsed from the AC file; carried through to the saved
          // result so ratings/race facts update automatically.
          contacts: en.contacts ?? null,
          envContacts: en.envContacts ?? null,
          cuts: en.cuts ?? null,
          overtakes: en.overtakes ?? null,
          lapsLed: en.lapsLed ?? null,
          laps: en.laps ?? null,
          cleanLaps: en.cleanLaps ?? null,
          consistencyMs: en.consistencyMs ?? null,
          consistencyPct: en.consistencyPct ?? null,
          gamePenalties: en.gamePenalties ?? null,
          gamePenaltySeconds: en.gamePenaltySeconds ?? null,
          stints: en.stints ?? null,
          suggestions: en.suggestions,
        };
      })
    );
  }

  async function handleFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setDone(null);
    setBusy(true);
    try {
      applyParsed(await api.importRace(file, targetRace?.id), { step: weekendStep });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  // `step` is the race of the two-race walk this session is loaded as
  // ("FEATURE" or "SPRINT"); null loads it as whatever the page is set to.
  async function loadRemote(id = remoteId, step = null) {
    if (!id) return;
    setError(null);
    setDone(null);
    setBusy(true);
    try {
      if (step) setTargetSession(step === "SPRINT" ? "SPRINT" : "RACE");
      setWeekendStep(step);
      applyParsed(await api.importRemoteResult(id, targetRace?.id), { step });
    } catch (err) {
      setError(err.message);
      setWeekendStep(null);
    } finally {
      setBusy(false);
    }
  }

  // The file loaded for one race of the walk is the other race: the two
  // sessions were the wrong way round. Swap them and load the right one for
  // the step that is open.
  async function swapWeekendSessions() {
    const feature = sprintRemoteId;
    const sprint = remoteId;
    setRemoteId(feature);
    setSprintRemoteId(sprint);
    setRemoteAuto(false);
    setSprintRemoteAuto(false);
    await loadRemote(weekendStep === "SPRINT" ? sprint : feature, weekendStep);
  }

  function setRow(i, patch) {
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
    // The warning names people. Touch the table and it has to be re-earned,
    // otherwise a second Save could ship a list nobody has actually read.
    setSkipsAcknowledged(false);
  }

  // An entrant who isn't on this season's roster yet but clearly raced: create
  // them on the spot (into the reserve pool by default) and map the row to the
  // fresh driver. A KNOWN person (same Steam GUID or same name in the series'
  // driver database) is added via from-db, so identity, Discord link and
  // career carry over — only a genuinely new name gets a blank row. This is
  // the "only add people who actually raced" workflow.
  const [creatingRow, setCreatingRow] = useState(null);
  // Flips true on the first Save press while entrants are still unmapped, which
  // turns the button into an explicit "yes, without them". Any change to the
  // mapping clears it, so the warning always describes the CURRENT table.
  const [skipsAcknowledged, setSkipsAcknowledged] = useState(false);
  // `name`/`field` let the co-driver of a shared car be created the same way:
  // the part of the joined name that is theirs, mapped onto coDriverId.
  async function createFromRow(i, { name: asName, field = "driverId" } = {}) {
    const r = rows[i];
    if (!r?.acDriverName) return;
    const name = (asName || r.acDriverName).trim();
    // The row's Steam id belongs to its first driver, never to the co-driver.
    const guid = field === "driverId" ? r.driverGuid : null;
    const reserve = (teams || []).find((t) => t.tier === 0) || (teams || [])[0];
    if (!reserve) return setError("No team to create the driver in. Create a team first.");
    setCreatingRow(i);
    setError(null);
    try {
      let known = null;
      try {
        const db = await api.adminDriverDb();
        known = (db.entries || []).find(
          (e) =>
            (guid && e.steamId && e.steamId === guid) ||
            e.name.trim().toLowerCase() === name.toLowerCase()
        );
      } catch {
        /* database unreachable: fall through to a fresh row */
      }
      const d = known
        ? await api.addDriverFromDb(known.sourceDriverId, reserve.id)
        : await api.createDriver({
            name,
            discordName: name,
            teamId: reserve.id,
            tier: reserve.tier,
          });
      setRow(i, { [field]: d.id });
      reloadTeams(); // the new driver appears in every row's picker
    } catch (err) {
      setError(err.message);
    } finally {
      setCreatingRow(null);
    }
  }

  // Entrants that will NOT reach the results. "Skip this row" is a real choice
  // and the dropdown says so — but it is also the DEFAULT for anyone the
  // matcher could not identify (rows start at `suggestedDriverId || ""`). So a
  // driver the import failed to recognise looks exactly like a driver the admin
  // deliberately left out, and on a twenty-car grid one missed picker means a
  // silent hole in the championship behind a green "Round saved". The safety
  // car is excluded on purpose and is never part of this.
  const willBeSkipped = rows.filter((r) => !r.driverId && !r.isSafetyCar);

  async function commit() {
    setError(null);
    if (!hasTarget) return setError("Choose the race this result belongs to first.");
    // Name them and make the admin press again. Not a block: leaving someone
    // out is legitimate. The point is that it has to be a decision.
    if (willBeSkipped.length && !skipsAcknowledged) {
      setSkipsAcknowledged(true);
      return;
    }
    const mapped = rows.filter((r) => r.driverId);
    // A co-driver counts as a seat too: nobody may sit in two cars.
    const coOf = (r) => (swapMode && r.coDriverId && r.coDriverId !== r.driverId ? r.coDriverId : null);
    const seats = mapped.flatMap((r) => (coOf(r) ? [r.driverId, coOf(r)] : [r.driverId]));
    const dupes = seats.filter((id, i, a) => a.indexOf(id) !== i);
    if (dupes.length) {
      const names = [...new Set(dupes)].map((id) => driverById.get(id)?.name || id).join(", ");
      return setError(`A driver is mapped to more than one entry: ${names}.`);
    }

    setBusy(true);
    try {
      const results = mapped.map((r) => ({
        driverId: r.driverId,
        // The second driver of a shared car (driver swap), null = alone.
        coDriverId: coOf(r),
        position: r.position,
        status: r.status,
        subForTeamId: r.subForTeamId || null,
        penaltySeconds: Number(r.penaltySeconds) || 0,
        // Steam GUID capture: the backend writes it onto Driver.steamId (only
        // when empty; a mismatch is reported, never overwritten). Never for the
        // safety car.
        driverGuid: r.driverGuid ?? null,
        isSafetyCar: !!r.isSafetyCar,
        // AC stores a huge sentinel for "no valid lap" — drop those.
        bestLapMs: r.bestLapMs > 0 && r.bestLapMs <= 1800000 ? r.bestLapMs : null,
        grid: r.grid ?? null,
        totalTimeMs: r.totalTimeMs ?? null,
        contacts: r.contacts ?? null,
        envContacts: r.envContacts ?? null,
        cuts: r.cuts ?? null,
        overtakes: r.overtakes ?? null,
        lapsLed: r.lapsLed ?? null,
        laps: r.laps ?? null,
        cleanLaps: r.cleanLaps ?? null,
        consistencyMs: r.consistencyMs ?? null,
        consistencyPct: r.consistencyPct ?? null,
        gamePenalties: r.gamePenalties ?? null,
        gamePenaltySeconds: r.gamePenaltySeconds ?? null,
        stints: r.stints ?? null,
      }));
      const body = {
        ...targetBody,
        track: meta.track,
        date: meta.date || null,
        // Save into the season the admin is editing (the season switcher),
        // matching the "Editing season: …" banner above the form.
        seasonId: currentSeason?.id,
        // Lets the server file the raw JSON under the right round on commit.
        archiveKey: parsed?.archiveKey || null,
        results,
      };
      let res;
      try {
        res = await api.commitRace(body);
      } catch (err) {
        // Overwrite guard: the round already has stored results. Ask, then
        // commit again with the explicit overwrite flag (a DB backup is taken
        // automatically right before the save).
        if (err.status === 409 && err.data?.needsConfirm) {
          if (!(await ask({ title: "Overwrite the stored results?", body: err.message, danger: true, confirmLabel: "Overwrite results" }))) {
            setBusy(false);
            return;
          }
          res = await api.commitRace({ ...body, overwrite: true });
        } else {
          throw err;
        }
      }
      // The optional quali rides along: attach it to the race that was just
      // committed — an uploaded file wins over the remote pick. Its failure
      // must never read as a failed race import.
      let qualiMsg = "";
      // A sprint commit answers with the CHILD row's id; the qualifying belongs
      // to the event, so the ride-along only runs with the feature import.
      if (!asSprint && (qualiFile || qualiRemoteId) && res.raceId) {
        try {
          const qres = qualiFile
            ? await api.importQuali(res.raceId, qualiFile)
            : await api.importRemoteQuali(res.raceId, qualiRemoteId);
          qualiMsg = ` ${qualiSummary(qres)}`;
        } catch (err) {
          qualiMsg = ` Qualifying NOT saved: ${err.message}`;
        }
        setQualiFile(null);
        setQualiRemoteId("");
        setQualiAuto(false);
      }
      const conflicts = res.steamIdConflicts || [];
      const conflictNote = conflicts.length
        ? ` Note: ${conflicts.length} Steam ID ${conflicts.length === 1 ? "conflict" : "conflicts"} left unchanged (${conflicts
            .map((c) => c.name)
            .join(", ")}). Check for a mis-mapping or a shared account.`
        : "";
      const savedMsg =
        res.number != null
          ? `Round ${res.number}${res.session === "SPRINT" ? " sprint" : res.session === "DIV2" ? " Division 2" : ""} saved. Standings recalculated.${qualiMsg}${conflictNote}`
          : `Training/event results saved (not scored).${qualiMsg}${conflictNote}`;
      setDone(savedMsg);
      setParsed(null);
      setRows([]);
      // Division 1's race is in and the round has a Division 2 race to come:
      // the next step is that one (after a sprint weekend's walk is through).
      const walkGoesOn = weekendStep === "FEATURE" && sprintRemoteId;
      if (offersDivision2 && !asDivision2 && !walkGoesOn && res.number != null) {
        setDiv2Next({ roundNumber: res.number });
      } else {
        setDiv2Next(null);
      }
      if (asDivision2 && res.number != null) {
        setDone(
          `Round ${res.number} Division 2 saved. Standings recalculated. ${
            targetRace?.resultCount > 0
              ? "Both divisions of this round are in."
              : "Division 1's race of this round is still to come."
          }${qualiMsg}${conflictNote}`
        );
      }
      // The two-race walk: the feature is in, the sprint is next. It loads
      // on its own from the session picked beside the feature's, so the
      // second half of the weekend is one more "save" and not a second visit.
      if (weekendStep === "FEATURE" && sprintRemoteId) {
        setWeekendStep("SPRINT");
        setTargetSession("SPRINT");
        try {
          applyParsed(await api.importRemoteResult(sprintRemoteId, targetRace?.id), { step: "SPRINT" });
          setDone(`${savedMsg} Now the sprint: check the drivers below and save again.`);
        } catch (err) {
          setWeekendStep(null);
          setError(`The feature race is saved, but the sprint could not be loaded: ${err.message}`);
        }
      } else if (weekendStep === "FEATURE") {
        // No sprint session on the server to hand over to: say what is left.
        setWeekendStep(null);
        setTargetSession("SPRINT");
        setDone(`${savedMsg} The sprint is still to come: pick its session above, or upload its file.`);
      } else if (weekendStep === "SPRINT") {
        setWeekendStep(null);
        setTargetSession("RACE");
        setDone(`${savedMsg} That was both races of the weekend: feature and sprint are in.`);
      }
      // A round created from a typed number now exists in the calendar, so the
      // picker can hold it like any other. Refresh and select it, which also
      // opens the qualifying card underneath for the session that just ran.
      seasonRaces.reload();
      loadArchive(targetRaceId === NEW_ROUND ? res.raceId : targetRaceId);
      if (targetRaceId === NEW_ROUND && res.raceId) {
        setTargetRaceId(res.raceId);
        setNewRoundNumber("");
      }
      setSkipsAcknowledged(false);
      onCommitted?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  // Leader's race time (fastest total among finishers) -> drives the gap column.
  const leaderMs = useMemo(() => {
    const t = rows.filter((r) => r.status === "FINISHED" && r.totalTimeMs > 0).map((r) => r.totalTimeMs);
    return t.length ? Math.min(...t) : null;
  }, [rows]);

  const serverPenalized = rows.filter((r) => r.serverPenaltySeconds > 0);
  const serverDisqualified = rows.filter((r) => r.serverDsq);
  const serverDsqAll = serverDsqEveryone(rows);

  const remoteList = remote.data?.results || [];
  const filteredRemote = remoteQuery.trim()
    ? remoteList.filter((r) =>
        `${r.dateStr || ""} ${r.track || ""} ${r.serverName || ""}`.toLowerCase().includes(remoteQuery.trim().toLowerCase())
      )
    : remoteList;
  // The sessions offered for the race being imported: in a round with two
  // divisions, only the ones of that division's own server.
  const offeredRemote = offersDivision2 ? sessionsOfDivision(filteredRemote, asDivision2) : filteredRemote;

  // What the picked round has, for the progress list at the top.
  const roundSprint = targetRace?.raceFormat === "SPRINT_FEATURE";
  const d1 = offersDivision2 ? "Division 1 " : "";
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const progressItems = targetRace
    ? [
        {
          key: "race",
          label: cap(`${d1}${roundSprint ? "feature race" : "race"}`),
          done: targetRace.resultCount > 0,
          detail: targetRace.resultCount > 0 ? `${targetRace.resultCount} results stored` : "not imported yet",
          onSelect: offersDivision2 ? () => chooseDivision(1) : null,
          selected: offersDivision2 && !asDivision2,
        },
        ...(roundSprint
          ? [
              {
                key: "sprint",
                label: cap(`${d1}sprint`),
                done: !!targetRace.sprintRaceId,
                detail: targetRace.sprintRaceId ? "stored" : "not imported yet",
                onSelect: offersDivision2 ? () => chooseDivision(1) : null,
                selected: offersDivision2 && !asDivision2,
              },
            ]
          : []),
        {
          key: "quali",
          label: cap(`${d1}qualifying`),
          done: !!targetRace.hasQuali,
          detail: targetRace.hasQuali
            ? "stored"
            : targetRace.resultCount > 0
              ? "not added yet, see below"
              : "comes with the race from the server",
        },
        ...(offersDivision2
          ? [
              {
                key: "div2",
                label: "Division 2 race",
                done: !!targetRace.division2RaceId,
                detail: targetRace.division2RaceId ? "stored" : "not imported yet",
                onSelect: () => chooseDivision(2),
                selected: asDivision2,
              },
            ]
          : []),
      ]
    : [];
  // Loading a race that is already stored replaces it: said once, where the
  // race is loaded.
  const replaceNote = !targetRace
    ? null
    : asDivision2
      ? targetRace.division2RaceId
        ? "Division 2's race of this round is already stored. Importing it again replaces that classification."
        : null
      : asSprint
        ? targetRace.sprintRaceId
          ? "The sprint is already stored. Importing it again replaces the sprint classification; the feature result is untouched."
          : null
        : targetRace.resultCount > 0
          ? `${targetRace.resultCount} results are already stored for this race. Importing it again replaces that classification.`
          : null;

  return (
    <div className="space-y-5">
      {/* The round. Nothing else on the page opens until one is picked, because
          every later question depends on it; it opens on the night that was
          just run, so most of the time it is already the right one. Under it,
          what the round has so far. */}
      <div className="card space-y-4 p-5">
        <div>
          <label htmlFor="import-round" className="mb-1.5 block font-mono text-[11px] font-bold uppercase tracking-wider text-medium">
            Round of {currentSeason ? `Season ${currentSeason.number}` : "this season"}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <select
              id="import-round"
              aria-label="Race this import is for"
              className="input max-w-md"
              value={targetRaceId}
              onChange={(e) => {
                setTargetRaceId(e.target.value);
                setNewRoundNumber("");
                setTargetSession("RACE");
                setWeekendStep(null);
                setQualiNote(null);
                setDone(null);
              }}
              disabled={seasonRaces.loading || busy}
            >
              <option value="">{seasonRaces.loading ? "Loading the calendar…" : "Choose a race…"}</option>
              {champRaces.length > 0 && (
                <optgroup label="Championship rounds">
                  {champRaces.map((r) => (
                    <option key={r.id} value={r.id}>
                      {`${raceLabel(r)} · ${raceState(r, !!currentSeason?.division2)}`}
                    </option>
                  ))}
                </optgroup>
              )}
              {otherRaces.length > 0 && (
                <optgroup label="Training and events">
                  {otherRaces.map((r) => (
                    <option key={r.id} value={r.id}>
                      {`${raceLabel(r)} · ${raceState(r, !!currentSeason?.division2)}`}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="Not in the calendar">
                <option value={NEW_ROUND}>A round that isn’t in the calendar yet…</option>
              </optgroup>
            </select>
            {targetRaceId === NEW_ROUND && (
              <input
                aria-label="Round number"
                className="input w-32"
                type="number"
                min="1"
                value={newRoundNumber}
                onChange={(e) => setNewRoundNumber(e.target.value)}
                placeholder="Round #"
              />
            )}
          </div>
        </div>
        {targetRace && <RoundProgress items={progressItems} disabled={busy} />}
        {targetRace && targetRace.number == null && (
          <p className="text-sm text-light">
            Training and event results are viewable on the Races page but never count towards any standings.
          </p>
        )}
        {isSprintWeekend && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm font-semibold text-medium">This weekend ran two races. Import</span>
              <select
                aria-label="How to import the sprint weekend"
                className="input max-w-xs"
                value={weekendMode}
                onChange={(e) => { setWeekendMode(e.target.value); setTargetSession("RACE"); setDone(null); }}
                disabled={busy || !!weekendStep}
              >
                <option value="BOTH">both: the feature race, then the sprint</option>
                <option value="ONE">one of them only</option>
              </select>
              {!importBoth && (
                <select
                  aria-label="Which race of the sprint weekend"
                  className="input max-w-xs"
                  value={targetSession}
                  onChange={(e) => { setTargetSession(e.target.value); setDone(null); }}
                  disabled={busy}
                >
                  <option value="RACE">the feature race (the first race of the evening, the main result)</option>
                  <option value="SPRINT">the sprint (the second race)</option>
                </select>
              )}
              {targetRace.sprintRaceId && (
                <span className="pill bg-surface2 text-light">sprint result already stored</span>
              )}
              {fileSession && !sessionMismatch && (
                <span className="pill bg-emerald-500/15 text-ok">
                  {fileSession === "SPRINT"
                    ? `detected: the sprint (${targetRace.sprintLaps} laps)`
                    : `detected: the feature race (${targetRace.raceLaps} laps)`}
                </span>
              )}
            </div>
            {importBoth && (
              <p className="text-sm text-light">
                Two sessions are picked from the race server below, the feature race and the sprint after it.
                Load the feature race, check and save it, and the sprint loads by itself for its own check and
                save. Both score full points under this round.
              </p>
            )}
          </div>
        )}
        {sessionMismatch && (
          <Notice kind="warn">
            {fileSession === "SPRINT"
              ? `This file looks like the sprint: its leader ran ${targetRace.sprintLaps} laps, the sprint distance. Saving it as the feature race would replace the feature's result with the sprint's.`
              : `This file looks like the feature race: its leader ran ${targetRace.raceLaps} laps, the feature distance. Saving it as the sprint would replace the sprint's result with the feature's.`}{" "}
            {weekendStep && remoteId && sprintRemoteId ? (
              <button type="button" className="font-bold underline" onClick={swapWeekendSessions} disabled={busy}>
                The two sessions are the wrong way round: swap them and load again
              </button>
            ) : (
              <button
                type="button"
                className="font-bold underline"
                onClick={() => { setTargetSession(fileSession); setWeekendStep(null); setDone(null); }}
                disabled={busy}
              >
                {fileSession === "SPRINT" ? "Import it as the sprint" : "Import it as the feature race"}
              </button>
            )}
          </Notice>
        )}
        {oddDistance && (
          <Notice kind="warn">
            The leader of this file ran {fileLaps} laps, which is neither the feature distance ({targetRace.raceLaps}) nor the
            sprint ({targetRace.sprintLaps}). Make sure it is the right session before you save it as the{" "}
            {asSprint ? "sprint" : "feature race"}.
          </Notice>
        )}
        {targetRaceId === NEW_ROUND && (
          <p className="text-sm text-medium">
            The round is created with this number when you save. Use it only for a race that was run but never
            entered in the calendar.
          </p>
        )}
        {targetRace &&
          targetRace.number != null &&
          archive.files &&
          archive.raceId === targetRace.id &&
          // With nothing imported there is no file to expect either: the list
          // above already says the round is empty.
          (archive.files.length > 0 || archive.error || targetRace.resultCount > 0) && (
          <ArchiveFiles files={archive.files} error={archive.error} sprintWeekend={isSprintWeekend} />
        )}
      </div>

      {hasTarget && (
        <div className="card space-y-5 p-5">
          <CardHead
            eyebrow="Step 1"
            title={
              asDivision2
                ? "Load the Division 2 race"
                : importBoth
                ? weekendStep === "SPRINT"
                  ? "Load the sprint (2 of 2)"
                  : `Load the ${d1}feature race and the sprint`
                : asSprint
                  ? `Load the ${d1}sprint`
                  : `Load the ${d1}${isSprintWeekend ? "feature race" : "race"}${targetRace?.resultCount ? " again" : ""}`
            }
          />
          {replaceNote && <p className="text-sm text-medium">{replaceNote}</p>}

          {/* Source A — straight from the race server */}
          <div className="rounded-xl border border-border bg-surface2/40 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-display text-sm font-bold uppercase tracking-tight text-dark">
                From the race server
              </span>
              <span className="pill bg-emerald-500/15 text-ok">recommended · penalty-corrected</span>
            </div>
            <p className="mt-1 text-sm text-light">
              {offersDivision2
                ? `Pull the finished race straight from ${asDivision2 ? "the second server, where Division 2 races" : "the main server, where Division 1 races"}. No file export needed.`
                : "Pull the finished race straight from the race servers. No file export needed."}
            </p>
            {remote.error ? (
              <p className="mt-3 text-sm text-warn">
                Couldn’t reach the race servers. Use the file upload below instead.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {remoteList.length > 8 && (
                  <input
                    aria-label="Filter by track or date"
                    className="input max-w-sm"
                    placeholder="Filter by track or date… (e.g. Monza, Spa)"
                    value={remoteQuery}
                    onChange={(e) => setRemoteQuery(e.target.value)}
                  />
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-24 text-sm font-semibold text-medium">{importBoth ? "Feature race" : asSprint ? "Sprint" : "Race"}</span>
                  <select
                    aria-label={importBoth ? "Feature race on the server" : "Race on the server"}
                    className="input max-w-sm"
                    value={remoteId}
                    onChange={(e) => { setRemoteId(e.target.value); setRemoteAuto(false); }}
                    disabled={remote.loading || busy || !!weekendStep}
                  >
                    <option value="">
                      {remote.loading
                        ? "Loading sessions…"
                        : remoteList.length
                        ? remoteId || !targetRace?.date
                          ? `Choose a race… (${offeredRemote.length})`
                          : `No race found for this night. Choose one… (${offeredRemote.length})`
                        : "No races on the servers"}
                    </option>
                    <SessionOptions sessions={offeredRemote} track={targetTrack} />
                  </select>
                  {remoteAuto && remoteId && (
                    <span className="pill bg-emerald-500/15 text-ok">found for this round</span>
                  )}
                  {weekendStep === "FEATURE" && <span className="pill bg-sky-500/15 text-link">loaded · 1 of 2</span>}
                  <button
                    className="btn-primary"
                    onClick={() => loadRemote(remoteId, importBoth ? "FEATURE" : null)}
                    disabled={!remoteId || busy || weekendStep === "SPRINT"}
                  >
                    {busy ? "Loading…" : importBoth ? "Load the feature race" : "Load"}
                  </button>
                </div>
                {/* The weekend's second race, picked beside the first. The
                    walk loads it by itself after the feature is saved; the
                    button is for a night when only the sprint is missing. */}
                {importBoth && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="w-24 text-sm font-semibold text-medium">Sprint</span>
                    <select
                      aria-label="Sprint on the server"
                      className="input max-w-sm"
                      value={sprintRemoteId}
                      onChange={(e) => { setSprintRemoteId(e.target.value); setSprintRemoteAuto(false); }}
                      disabled={remote.loading || busy || !!weekendStep}
                    >
                      <option value="">
                        {remote.loading ? "Loading sessions…" : "No sprint session yet — choose one…"}
                      </option>
                      <SessionOptions sessions={offeredRemote} track={targetTrack} />
                    </select>
                    {sprintRemoteAuto && sprintRemoteId && (
                      <span className="pill bg-emerald-500/15 text-ok">found: the session after the feature</span>
                    )}
                    {weekendStep === "SPRINT" && <span className="pill bg-sky-500/15 text-link">loaded · 2 of 2</span>}
                    <button
                      className="btn-secondary"
                      onClick={() => loadRemote(sprintRemoteId, "SPRINT")}
                      disabled={!sprintRemoteId || busy || !!weekendStep}
                    >
                      Load the sprint only
                    </button>
                    {weekendStep && (
                      <button
                        type="button"
                        className="text-sm font-semibold text-medium underline"
                        onClick={() => { setWeekendStep(null); setTargetSession("RACE"); setParsed(null); setRows([]); setDone(null); setError(null); }}
                        disabled={busy}
                      >
                        Start the weekend over
                      </button>
                    )}
                  </div>
                )}
                {/* second row: the qualifying session, auto-found for the picked
                    race (same circuit, right before the start). Saved together
                    with the race on confirm. */}
                {remoteId && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="w-24 text-sm font-semibold text-medium">Qualifying</span>
                    <select
                      aria-label="Qualifying session"
                      className="input max-w-sm"
                      value={qualiRemoteId}
                      onChange={(e) => { setQualiRemoteId(e.target.value); setQualiAuto(false); }}
                      disabled={remoteQuali.loading || busy}
                    >
                      <option value="">
                        {remoteQuali.loading ? "Looking for qualifying…" : "No qualifying session"}
                      </option>
                      <SessionOptions sessions={remoteQuali.data?.results || []} track={targetTrack} />
                    </select>
                    {qualiAuto && qualiRemoteId && (
                      <span className="pill bg-emerald-500/15 text-ok">qualifying auto-found</span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* divider */}
          <div className="flex items-center gap-3 font-mono text-[11px] uppercase tracking-wider text-faint">
            <span className="h-px flex-1 bg-border" />
            or
            <span className="h-px flex-1 bg-border" />
          </div>

          {/* Source B — manual file upload */}
          <div>
            <div className="font-display text-sm font-bold uppercase tracking-tight text-dark">
              Upload a result file
            </div>
            <p className="mt-1 text-sm text-light">
              The AC result JSON exported from Content Manager / AC Server. Driver names are
              fuzzy-matched; review and confirm the mapping before saving.
            </p>
            <input
              aria-label="Upload a result file"
              type="file"
              accept="application/json,.json"
              onChange={handleFile}
              className="transition mt-3 block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-primary file:px-4 file:py-2 file:font-semibold file:text-onbrand hover:file:bg-primary-dark"
            />
          </div>
        </div>
      )}

      {/* Qualifying on its own. Only for a race whose result is already stored:
          before that there is nothing to attach it to, and a fresh import
          carries its qualifying along when the race is loaded anyway. */}
      {targetRace && targetRace.resultCount > 0 && (
        <div className="card space-y-3 p-5">
          <CardHead
            eyebrow="Optional"
            title={targetRace.hasQuali ? "Replace the qualifying of this race" : "Add the qualifying of this race"}
          />
          <p className="text-sm text-light">
            {targetRace.hasQuali
              ? `${raceLabel(targetRace)} already has a qualifying classification. Attaching another one replaces it.`
              : `${raceLabel(targetRace)} has its result but no qualifying yet. Attach the QUALIFY session and the race gets a Qualifying tab next to its result.`}{" "}
            Entrants are matched automatically by Steam ID, then name.
          </p>
          {!remoteQuali.error && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Qualifying session on the server"
                className="input max-w-sm"
                value={qualiAttachRemoteId}
                onChange={(e) => { setQualiAttachRemoteId(e.target.value); setQualiAttachAuto(false); }}
                disabled={remoteQuali.loading || qualiBusy}
              >
                <option value="">
                  {remoteQuali.loading ? "Looking for qualifying…" : "Choose a qualifying session…"}
                </option>
                <SessionOptions sessions={remoteQuali.data?.results || []} track={targetTrack} />
              </select>
              {qualiAttachAuto && qualiAttachRemoteId && (
                <span className="pill bg-emerald-500/15 text-ok">found for this round</span>
              )}
              <button className="btn-primary" onClick={attachRemoteQuali} disabled={!qualiAttachRemoteId || qualiBusy}>
                {qualiBusy ? "Saving…" : "Attach"}
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-light">
              or upload the file:
            </span>
            <input
              aria-label="Qualifying result file"
              type="file"
              accept="application/json,.json"
              disabled={qualiBusy}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                setQualiNote(null);
                setQualiBusy(true);
                try {
                  setQualiNote({ kind: "success", text: qualiSummary(await api.importQuali(targetRace.id, file)) });
                  seasonRaces.reload();
                } catch (err) {
                  setQualiNote({ kind: "error", text: err.message });
                } finally {
                  setQualiBusy(false);
                }
              }}
              className="transition block text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-primary file:px-4 file:py-2 file:font-semibold file:text-onbrand hover:file:bg-primary-dark file:disabled:opacity-50"
            />
          </div>
          {qualiBusy && <p className="text-sm text-light">Uploading…</p>}
          {qualiNote && <Notice kind={qualiNote.kind}>{qualiNote.text}</Notice>}
        </div>
      )}

      {busy && !parsed && <p className="text-sm text-light">Working…</p>}
      {error && <Notice kind="error">{error}</Notice>}
      {done && <Notice kind="success">{done}</Notice>}
      {div2Next && (
        <div className="card flex flex-wrap items-center gap-3 border-2 border-brand/60 p-4">
          <div className="min-w-[12rem] flex-1">
            <div className="font-display text-sm font-bold uppercase tracking-tight text-dark">
              Next: Round {div2Next.roundNumber}, Division 2
            </div>
            <p className="text-sm text-light">
              The same night&rsquo;s race on the second server. It loads by itself; check the drivers and save.
            </p>
          </div>
          <button type="button" className="btn-primary" onClick={continueWithDivision2} disabled={busy}>
            Import the Division 2 race
          </button>
          <button type="button" className="text-sm font-semibold text-medium underline" onClick={() => setDiv2Next(null)}>
            Later
          </button>
        </div>
      )}

      {parsed && (
        <div className="space-y-4">
          {pitNote && <Notice kind={pitNote.kind}>{pitNote.text}</Notice>}
          <div className="card p-5">
            <CardHead
              eyebrow="Step 2"
              title={`Check the drivers and save into ${
                targetRace ? raceLabel(targetRace) : `Round ${newRoundNumber}`
              }${
                weekendStep === "FEATURE"
                  ? " · feature race (1 of 2)"
                  : weekendStep === "SPRINT"
                    ? " · sprint (2 of 2)"
                    : asSprint
                      ? " · sprint"
                      : isSprintWeekend
                        ? " · feature race"
                        : ""
              }`}
            />
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Track" tone="plain">
                <input
                  className="input"
                  value={meta.track}
                  onChange={(e) => setMeta((m) => ({ ...m, track: e.target.value }))}
                />
              </Field>
              <Field label="Date" tone="plain">
                <input
                  className="input"
                  type="date"
                  value={meta.date}
                  onChange={(e) => setMeta((m) => ({ ...m, date: e.target.value }))}
                />
              </Field>
              {/* The qualifying is only asked for once. A session picked in step
                  1 already rides along on save, so the upload would be a second
                  answer to a question that has one. */}
              {qualiRemoteId ? (
                <Field label="Qualifying" tone="plain">
                  <p className="pt-2 text-sm text-medium">
                    {pickedQuali ? fmtRemote(pickedQuali) : "Session from the race server"} is saved with the race.
                  </p>
                </Field>
              ) : (
                <Field
                  label={<>Qualifying JSON <span className="font-normal text-light">(optional)</span></>}
                  tone="plain"
                  className="sm:col-span-3"
                  hint="The AC QUALIFY result JSON of the same event. Saved together with the race: entrants are matched automatically (Steam ID first, then name) and the race gets a Qualifying tab on the Races page."
                >
                  <input
                    type="file"
                    accept="application/json,.json"
                    onChange={(e) => setQualiFile(e.target.files?.[0] || null)}
                    className="transition block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-surface2 file:px-4 file:py-2 file:font-semibold file:text-dark hover:file:bg-border"
                  />
                </Field>
              )}
            </div>
          </div>

          <div className="card space-y-3 p-5">
            <CardHead eyebrow="Penalties" title="Time penalties from the race server" />
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Time penalties from the race server">
              {[
                ["KEEP", "Keep them"],
                ["OWN", "Decide ourselves"],
              ].map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={penaltyMode === mode}
                  className={penaltyMode === mode ? "btn-primary" : "btn-secondary"}
                  onClick={() => changePenaltyMode(mode)}
                  disabled={busy}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="text-sm text-light">
              {penaltyMode === "KEEP"
                ? "The seconds and disqualifications the race server handed out are filled into the table. Change or clear any of them there before saving."
                : "The race server's seconds and disqualifications are ignored: every car is placed where it crossed the line, and only the penalties your stewards enter count."}{" "}
              Saved for the whole series, so the next import starts the same way.
            </p>
            {serverPenalized.length > 0 ? (
              <p className="text-sm text-medium">
                In this file: {serverPenalized.map((r) => `${r.acDriverName} +${r.serverPenaltySeconds}s`).join(", ")}
              </p>
            ) : (
              <p className="text-sm text-light">This file carries no time penalties from the race server.</p>
            )}
            {serverDsqAll ? (
              <Notice kind="warn">
                The race server disqualified every car in this file. That is its mandatory pit stop rule, not a steward
                call, so all of them start as finished here. Set a DSQ by hand where one is really meant, and switch
                the pit stop rule off on the server for races without a stop.
              </Notice>
            ) : (
              serverDisqualified.length > 0 && (
                <p className="text-sm text-medium">
                  Disqualified by the server: {serverDisqualified.map((r) => r.acDriverName).join(", ")}
                </p>
              )
            )}
            {penaltyModeError && <Notice kind="error">{penaltyModeError}</Notice>}
          </div>

          <div className="card space-y-3 p-5">
            <CardHead eyebrow="Driver swap" title="Drivers per car" />
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Drivers per car">
              {[
                [false, "One driver per car"],
                [true, "Two drivers per car"],
              ].map(([on, label]) => (
                <button
                  key={label}
                  type="button"
                  role="radio"
                  aria-checked={swapMode === on}
                  className={swapMode === on ? "btn-primary" : "btn-secondary"}
                  onClick={() => {
                    setSwapMode(on);
                    setSkipsAcknowledged(false);
                  }}
                  disabled={busy}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="text-sm text-light">
              {swapMode
                ? "For a race with driver changes: every car gets a co-driver field under its driver, and both get the result."
                : "A normal race: one driver per car, no co-driver fields."}{" "}
              {rows.some((r) => sharedNameParts(r.acDriverName).length > 1)
                ? "This file has shared cars in it, so it started on two."
                : "Only for this import."}
            </p>
          </div>

          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-surface2 text-left text-light">
                    <th className="px-3 py-2 text-center" title="Where the car crossed the line, before any time penalty">Finish</th>
                    <th className="px-3 py-2 text-center" title="Total race time (leader) or gap behind the leader">Time / Gap</th>
                    <th className="px-3 py-2">AC Name</th>
                    <th className="px-3 py-2">Driver</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Team (this race)</th>
                    <th
                      className="px-3 py-2 text-center"
                      title="Time penalty in seconds (e.g. 5 or 10). It's added to the driver's race time and the field is re-sorted. The preview below updates live."
                    >
                      Penalty (sec)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => {
                    const driver = driverById.get(r.driverId);
                    return (
                      <tr
                        key={i}
                        className={`border-b border-border last:border-0 ${r.isSafetyCar ? "opacity-45" : ""}`}
                      >
                        <td className="px-3 py-2 text-center font-mono">{r.position}</td>
                        <td className="px-3 py-2 text-center font-mono text-xs text-light">{fmtTimeCell(r, leaderMs)}</td>
                        <td className="px-3 py-2 font-medium text-dark">
                          {r.acDriverName}
                          {r.isSafetyCar && (
                            <span className="ml-2 pill bg-surface2 text-light">safety car</span>
                          )}
                          {!r.isSafetyCar && r.maybeSafetyCar && (
                            <span
                              className="ml-2 pill bg-surface2 text-light"
                              title="Usually drives the safety car, but this car isn't one, so this looks like a real drive. Nothing was guessed for it; pick them from the list. Their lap and incident data is kept either way."
                            >
                              safety car?
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <select
                            aria-label={`Driver for ${r.acDriverName}`}
                            className="input py-1"
                            value={r.driverId}
                            onChange={(e) =>
                              setRow(i, {
                                driverId: e.target.value,
                                subForTeamId: "",
                                marketFor: null,
                                // Nobody shares a car with themselves.
                                ...(e.target.value && e.target.value === r.coDriverId ? { coDriverId: "", coMatchedBy: null } : {}),
                              })
                            }
                          >
                            <option value="">Skip this row</option>
                            {drivers.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.name} ({d.team.name})
                              </option>
                            ))}
                          </select>
                          {!r.driverId && !r.isSafetyCar && (
                            <button
                              type="button"
                              className="transition mt-1 text-xs font-semibold text-link hover:underline disabled:opacity-50"
                              disabled={busy || creatingRow != null}
                              title="Creates this entrant as a new driver in the reserve pool and maps the row to them. Move them into a team later in the Drivers tab."
                              onClick={() => createFromRow(i, { name: sharedNameParts(r.acDriverName)[0] })}
                            >
                              {creatingRow === i
                                ? "Creating…"
                                : `+ Create "${sharedNameParts(r.acDriverName)[0] || r.acDriverName}" as new driver`}
                            </button>
                          )}
                          {r.driverId && r.matchedBy === "steam" && (
                            <div
                              className="mt-1 font-mono text-[10px] uppercase tracking-wider text-ok"
                              title="Matched by Steam ID, not by name. This one is certain."
                            >
                              ✓ matched by Steam ID
                            </div>
                          )}
                          {swapMode && !r.isSafetyCar && r.driverId && (
                            <CoDriverPicker
                              row={r}
                              drivers={drivers}
                              busy={busy || creatingRow != null}
                              creating={creatingRow === i}
                              onChange={(patch) => setRow(i, patch)}
                              onCreate={(name) => createFromRow(i, { name, field: "coDriverId" })}
                              ownName={driverById.get(r.driverId)?.name}
                            />
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <select
                            aria-label={`Status for ${r.acDriverName}`}
                            className="input py-1"
                            value={r.status}
                            onChange={(e) => setRow(i, { status: e.target.value })}
                          >
                            {STATUSES.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-2">
                          <select
                            aria-label={`Team this race for ${r.acDriverName}`}
                            className="input py-1 disabled:opacity-40"
                            disabled={!r.driverId}
                            value={r.subForTeamId}
                            onChange={(e) => setRow(i, { subForTeamId: e.target.value })}
                          >
                            <option value="">
                              {driver ? `Default · ${driver.team.name}` : "Map a driver first"}
                            </option>
                            {(teams || [])
                              .filter((t) => (asDivision2 ? t.tier === 3 : t.tier === 1 || t.tier === 2))
                              .map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.name}
                                </option>
                              ))}
                            {(teams || [])
                              .filter((t) => t.tier === 0)
                              .map((t) => (
                                <option key={t.id} value={t.id}>
                                  No team ({t.name})
                                </option>
                              ))}
                          </select>
                          {r.marketFor && r.subForTeamId && (
                            <div className="mt-1 font-mono text-[10px] uppercase tracking-wider text-ok">
                              ↩ Driver Market · for {r.marketFor}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center">
                          <input
                            aria-label={`Penalty in seconds for ${r.acDriverName}`}
                            className="input w-16 py-1 text-center"
                            type="number"
                            min="0"
                            step="5"
                            value={r.penaltySeconds}
                            onChange={(e) => setRow(i, { penaltySeconds: e.target.value })}
                          />
                          {r.serverPenaltySeconds > 0 && (
                            <div
                              className={`mt-1 font-mono text-[10px] uppercase tracking-wider ${
                                penaltyMode === "KEEP" ? "text-warn" : "text-light line-through"
                              }`}
                              title={
                                penaltyMode === "KEEP"
                                  ? "Handed out by the race server and filled in above."
                                  : "Handed out by the race server, ignored for this import."
                              }
                            >
                              server +{r.serverPenaltySeconds}s
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <RacePreview request={{ ...targetBody, results: rows }} />

          {willBeSkipped.length > 0 && (
            <div
              className={`rounded-lg border px-4 py-3 text-sm ${
                skipsAcknowledged ? "border-warn/40 bg-warn/10 text-warn" : "border-border bg-surface2 text-medium"
              }`}
            >
              <p className="font-semibold">
                {willBeSkipped.length === 1
                  ? "1 entrant is set to Skip this row and will not appear in the results:"
                  : `${willBeSkipped.length} entrants are set to Skip this row and will not appear in the results:`}
              </p>
              <p className="mt-1">{willBeSkipped.map((r) => r.acDriverName).join(", ")}</p>
              <p className="mt-2 text-xs">
                {skipsAcknowledged
                  ? "Press save again to import the round without them, or pick a driver for each name above."
                  : "Anyone the file could not match to a driver starts out skipped, so check this list before saving."}
              </p>
            </div>
          )}

          <div className="flex items-center gap-3">
            <button className="btn-primary" onClick={commit} disabled={busy}>
              {busy
                ? "Saving…"
                : skipsAcknowledged && willBeSkipped.length
                  ? `Save without ${willBeSkipped.length} ${willBeSkipped.length === 1 ? "entrant" : "entrants"}`
                  : "Confirm & save round"}
            </button>
            <button className="btn-secondary" onClick={() => setParsed(null)} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
