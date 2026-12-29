import { useCallback, useMemo, useState } from "react";
import { api } from "../api/client.js";
import { useApi } from "../hooks/useApi.js";
import { ErrorBox } from "./ui.jsx";
import { fmtDateShort } from "../utils/format.js";
import SlidingTabs from "./SlidingTabs.jsx";
import AdminResultGraphic from "./AdminResultGraphic.jsx";
import AdminStandingsGraphic from "./AdminStandingsGraphic.jsx";
import AdminDiscordPost from "./AdminDiscordPost.jsx";
import AdminRaceRecap from "./AdminRaceRecap.jsx";
import AdminNewsReports from "./AdminNewsReports.jsx";
import { useJumpView } from "../hooks/useJumpView.js";
import { useSharedRound } from "../hooks/useSharedRound.js";
import { latestPastRace } from "../utils/sharedRound.js";

// ---------------------------------------------------------------------------
// Admin → Content: everything a finished round gets published AS.
//
// The poster and the Discord message are one job done in one sitting: you look
// at the picture, you read the text that goes with it, you post. They used to
// be a tab apart, with the message tucked under the results editor, which meant
// posting a round involved saving a table you had not come here to touch.
//
// One round picker at the top drives both, because they are always about the
// same round, and two pickers that can disagree is a way of sending last week's
// picture with this week's text.
// ---------------------------------------------------------------------------

const VIEWS = [
  { key: "graphic", label: "Result" },
  { key: "standings", label: "Standings" },
  { key: "post", label: "Discord post" },
  // The recap members get after a round: the other thing a finished round is
  // turned into. It has its own round picker (it previews any driver's), so
  // the round select above steps aside for it.
  { key: "recap", label: "Race recap" },
  // Race reports for the news page, written from the results. Picks several
  // rounds at once, so it too has its own picker.
  { key: "news", label: "News" },
];

// What a member with the graphics role sees (backend lib/graphicsRole.js).
const GRAPHICS_VIEWS = VIEWS.filter((v) => v.key === "graphic" || v.key === "standings");

// The views that bring their own round picker; the shared one steps aside.
const OWN_PICKER = new Set(["recap", "news"]);

const fmtDate = (d) => (d ? fmtDateShort(d) : "no date");

export default function AdminContent({ jumpView = null, jumpKey = null, readOnly = false }) {
  const { data: races, error, reload } = useApi(useCallback(() => api.races(), []));
  const [pickedView, setView] = useJumpView(jumpView, jumpKey, "graphic", "content");
  const views = readOnly ? GRAPHICS_VIEWS : VIEWS;
  const view = views.some((v) => v.key === pickedView) ? pickedView : "graphic";
  // Bumped whenever the poster's ingredients change on the Graphic side (a car
  // uploaded, a flag filled in). The message half draws its own copy of the
  // poster, and this is what tells it to go and fetch the new one — otherwise
  // you fix the artwork, click across, and post the version from before.
  const [artVersion, setArtVersion] = useState(0);

  // Every round that HAS a classification, which is the only thing either half
  // can work from. Trainings and special events count: they get imported and
  // their result gets announced like any other, and leaving them out here would
  // quietly take away the only way to post one.
  const finished = useMemo(
    () =>
      [...(races || [])]
        .filter((r) => r.isCompleted && (r.resultCount ?? 1) > 0)
        .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0)),
    [races]
  );

  // "R7", or what the round is instead of a round.
  const roundOf = (r) => {
    const kind = r.type || (r.isSpecialEvent ? "SPECIAL" : "CHAMPIONSHIP");
    if (kind === "TRAINING") return "Training";
    if (kind === "SPECIAL") return "Event";
    return r.number != null ? `R${r.number}` : "Session";
  };

  // Opens on the round the other race-weekend tabs were last on, or else the
  // latest one that has been run (hooks/useSharedRound.js).
  const [raceId, setRaceId] = useSharedRound(
    races ? finished.map((r) => r.id) : null,
    // (A season whose rounds carry no dates, like the old archive ones, gets
    // the first round of the list, as before.)
    latestPastRace(finished, { completedOnly: true })?.id || finished[0]?.id
  );

  const selectedRace = useMemo(() => finished.find((r) => r.id === raceId) || null, [finished, raceId]);

  // Division 2 races its rounds on the second server and gets a result poster
  // and a Discord post of its own, sent separately. A round that has one shows
  // a Division 1 / Division 2 switch, and the poster and the post then work
  // from that division's race, and the standings from that division's tables.
  const [division, setDivision] = useState(1);
  const div2RaceId = selectedRace?.division2RaceId || null;
  const shownDivision = div2RaceId ? division : 1;
  const resultRaceId = shownDivision === 2 ? div2RaceId : raceId;

  return (
    <div className="space-y-5">
      {error && <ErrorBox message={error} onRetry={reload} />}

      {/* The round, then what you are making of it. Both live in the same
          bar so it always reads as one sentence. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {!OWN_PICKER.has(view) && finished.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Round"
              className="input w-auto max-w-[18rem] py-2 text-sm font-semibold"
              value={raceId}
              onChange={(e) => setRaceId(e.target.value)}
            >
              {finished.map((r) => (
                <option key={r.id} value={r.id}>
                  {roundOf(r)} {r.track} · {fmtDate(r.date)}
                </option>
              ))}
            </select>
            {div2RaceId && (
              <SlidingTabs
                items={[
                  { key: 1, label: "Division 1" },
                  { key: 2, label: "Division 2" },
                ]}
                value={shownDivision}
                onChange={setDivision}
                btnClassName="px-3 py-1.5 text-xs"
              />
            )}
          </div>
        ) : (
          <span />
        )}
        <SlidingTabs items={views} value={view} onChange={setView} btnClassName="px-4 py-1.5 text-xs" />
      </div>

      {view === "recap" && <AdminRaceRecap />}
      {view === "news" && <AdminNewsReports rounds={finished} roundOf={roundOf} />}

      {!OWN_PICKER.has(view) && finished.length === 0 ? (
        <p className="card p-5 text-sm text-light">No finished round in this season yet.</p>
      ) : finished.length > 0 && (
        <>
          {/* Both stay mounted: switching back to the poster should not redraw
              it, and switching away must not throw away a message you have
              spent five minutes editing. */}
          <div className={view === "graphic" ? "" : "hidden"}>
            <AdminResultGraphic
              raceId={resultRaceId}
              artVersion={artVersion}
              onArtChange={() => setArtVersion((v) => v + 1)}
              readOnly={readOnly}
            />
          </div>
          {/* The standings poster is about the same round, read as "the table
              after this one". It takes the whole race rather than the id
              because what it needs is the ROUND NUMBER, and a training session
              does not have one. */}
          <div className={view === "standings" ? "" : "hidden"}>
            {view === "standings" && (
              <AdminStandingsGraphic
                race={selectedRace}
                division={shownDivision}
                artVersion={artVersion}
                onArtChange={() => setArtVersion((v) => v + 1)}
                readOnly={readOnly}
              />
            )}
          </div>
          <div className={view === "post" ? "" : "hidden"}>
            {raceId && !readOnly && <AdminDiscordPost raceId={resultRaceId} race={selectedRace} division={shownDivision} artVersion={artVersion} />}
          </div>
        </>
      )}
    </div>
  );
}
