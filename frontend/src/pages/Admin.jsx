import { Fragment, lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Armchair, Bug, CalendarClock, ChevronDown, ChevronRight, ChevronUp, Hand, RotateCcw, UserMinus, UserRoundPlus, UserRoundX } from "lucide-react";
import { shrinkImage } from "../utils/imageResize.js";
import { api, getToken, setToken } from "../api/client.js";
import { useApi } from "../hooks/useApi.js";
import { useAuth } from "../hooks/useAuth.js";
import { useSeason } from "../context/SeasonContext.jsx";
import { useSeries } from "../context/SeriesContext.jsx";
import { PageHeader, ErrorBox, Notice, CardHead, DriverAvatar, Field, SafetyCarBadge, Skeleton, CheckField } from "../components/ui.jsx";
import { useAsk, Modal } from "../components/overlay.jsx";
import SlidingTabs from "../components/SlidingTabs.jsx";
import { useJumpView } from "../hooks/useJumpView.js";
import { useUnsavedGuard, UnsavedHint } from "../hooks/useUnsavedGuard.js";
import { useSharedRound } from "../hooks/useSharedRound.js";
import { confirmLeave } from "../utils/unsavedGuard.js";
import { latestPastRace, rememberRound } from "../utils/sharedRound.js";
import { fmtDateShort } from "../utils/format.js";
import { fmtRaceTime } from "../utils/raceTime.js";
import { BATCH_MAX, REPEAT_DAYS, TRACK_TBA, knownTrackNames, nextFreeRoundNumber, planProblem, planRounds } from "../utils/roundBatch.js";
import { CIRCUITS } from "../data/circuits.js";
import TeamLogo from "../components/TeamLogo.jsx";
import { MARKET_CHANGED_EVENT, useAdminAttention } from "../hooks/useAdminAttention.js";
import AdminSearch from "../components/AdminSearch.jsx";
// The navigation itself: the same twenty-one tabs as either the strip across
// the top or a folding list down the left, plus the switch between the two.
import AdminNav, { AdminNavToggle } from "../components/AdminNav.jsx";
import { NAV_RAIL, useAdminNavMode } from "../hooks/useAdminNavMode.js";
import RacePreview from "../components/RacePreview.jsx";
import QualiInput, { qualiPayload } from "../components/QualiInput.jsx";
import StewardPenalties from "../components/StewardPenalties.jsx";
import TransferDialog from "../components/TransferDialog.jsx";
import AdminSeasonWizard from "../components/AdminSeasonWizard.jsx";
import AdminSeasonBanner from "../components/AdminSeasonBanner.jsx";
import AdminSeasonAwards from "../components/AdminSeasonAwards.jsx";
import TabNotice from "../components/TabNotice.jsx";
import { FilterChip, SearchField } from "../components/AdminFilters.jsx";
import { HelpNote } from "../components/ui.jsx";
import { teamLabel, tierLabel } from "../utils/teamLabel.js";
// The tab strip and the searchable list of what each tab does live together in
// one place, so a new tab and its search entries are added side by side.
import { resolveTab } from "../data/adminIndex.js";
import { formatLapTime } from "../utils/telemetryAnalysis.js";
import { SOCIAL_META, SocialIcon } from "../components/SocialLinks.jsx";
import { isSteamId64 } from "../utils/steamId.js";
import { fmtDuration, fmtGap } from "../utils/raceDuration.js";
import { fmtRaceDate, NO_VALUE} from "../utils/format.js";

// Each tab is its own chunk: only one panel is ever on screen, and loading all
// of them up front made the admin area one download of well over half a
// megabyte before anything showed. Once the page is up they are fetched in the
// background (see prefetchTabs), so switching tabs is still instant.
const TAB_CHUNKS = {
  AdminImport: () => import("../components/AdminImport.jsx"),
  AdminRatings: () => import("../components/AdminRatings.jsx"),
  AdminTelemetry: () => import("../components/AdminTelemetry.jsx"),
  AdminMedia: () => import("../components/AdminMedia.jsx"),
  AdminContent: () => import("../components/AdminContent.jsx"),
  AdminDownloads: () => import("../components/AdminDownloads.jsx"),
  AdminRaceInfo: () => import("../components/AdminRaceInfo.jsx"),
  AdminWelcomeFaq: () => import("../components/AdminWelcomeFaq.jsx"),
  AdminHelp: () => import("../components/AdminHelp.jsx"),
  AdminPrivacy: () => import("../components/AdminPrivacy.jsx"),
  AdminWidgets: () => import("../components/AdminWidgets.jsx"),
  AdminTracks: () => import("../components/AdminTracks.jsx"),
  AdminAttendance: () => import("../components/AdminAttendance.jsx"),
  AdminSocialFeed: () => import("../components/AdminSocialFeed.jsx"),
  AdminLinkPreviews: () => import("../components/AdminLinkPreviews.jsx"),
  AdminHealth: () => import("../components/AdminHealth.jsx"),
  AdminActivityLog: () => import("../components/AdminActivityLog.jsx"),
  AdminWrappedViews: () => import("../components/AdminWrappedViews.jsx"),
  AdminMembers: () => import("../components/AdminMembers.jsx"),
  AdminNotifications: () => import("../components/AdminNotifications.jsx"),
  AdminPushStats: () => import("../components/AdminPushStats.jsx"),
  AdminFeedback: () => import("../components/AdminFeedback.jsx"),
  AdminTeamSignups: () => import("../components/AdminTeamSignups.jsx"),
  AdminTokens: () => import("../components/AdminTokens.jsx"),
  AdminReports: () => import("../components/AdminReports.jsx"),
  AdminDiscordConnections: () => import("../components/AdminDiscordConnections.jsx"),
  AdminTransfers: () => import("../components/AdminTransfers.jsx"),
  RaceControlDesk: () => import("../components/RaceControlDesk.jsx"),
};
const AdminImport = lazy(TAB_CHUNKS.AdminImport);
const AdminRatings = lazy(TAB_CHUNKS.AdminRatings);
const AdminTelemetry = lazy(TAB_CHUNKS.AdminTelemetry);
const AdminMedia = lazy(TAB_CHUNKS.AdminMedia);
const AdminContent = lazy(TAB_CHUNKS.AdminContent);
const AdminDownloads = lazy(TAB_CHUNKS.AdminDownloads);
const AdminRaceInfo = lazy(TAB_CHUNKS.AdminRaceInfo);
const AdminWelcomeFaq = lazy(TAB_CHUNKS.AdminWelcomeFaq);
const AdminHelp = lazy(TAB_CHUNKS.AdminHelp);
const AdminPrivacy = lazy(TAB_CHUNKS.AdminPrivacy);
const AdminWidgets = lazy(TAB_CHUNKS.AdminWidgets);
const AdminTracks = lazy(TAB_CHUNKS.AdminTracks);
const AdminAttendance = lazy(TAB_CHUNKS.AdminAttendance);
const AdminSocialFeed = lazy(TAB_CHUNKS.AdminSocialFeed);
const AdminLinkPreviews = lazy(TAB_CHUNKS.AdminLinkPreviews);
const AdminHealth = lazy(TAB_CHUNKS.AdminHealth);
const AdminActivityLog = lazy(TAB_CHUNKS.AdminActivityLog);
const AdminWrappedViews = lazy(TAB_CHUNKS.AdminWrappedViews);
const AdminMembers = lazy(TAB_CHUNKS.AdminMembers);
const AdminNotifications = lazy(TAB_CHUNKS.AdminNotifications);
const AdminPushStats = lazy(TAB_CHUNKS.AdminPushStats);
const AdminFeedback = lazy(TAB_CHUNKS.AdminFeedback);
const AdminTeamSignups = lazy(TAB_CHUNKS.AdminTeamSignups);
const AdminTokens = lazy(TAB_CHUNKS.AdminTokens);
const AdminReports = lazy(TAB_CHUNKS.AdminReports);
const AdminDiscordConnections = lazy(TAB_CHUNKS.AdminDiscordConnections);
const AdminTransfers = lazy(TAB_CHUNKS.AdminTransfers);
const RaceControlDesk = lazy(TAB_CHUNKS.RaceControlDesk);

// Warm the tab chunks one after another while the browser is idle. The import
// is cached, so a tab opened later renders without a loading state. Failures
// are ignored: the lazy() import retries when the tab is actually opened.
let tabsPrefetched = false;
function prefetchTabs() {
  // Once per visit: the page remounts on every season or series switch.
  if (tabsPrefetched) return;
  tabsPrefetched = true;
  const loaders = Object.values(TAB_CHUNKS);
  const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 200));
  const next = () => {
    const load = loaders.shift();
    if (!load) return;
    load().catch(() => {}).finally(() => idle(next));
  };
  idle(next);
}

// What a tab shows while its chunk is on the way (the first time it is opened).
function TabSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <Skeleton className="h-16 w-full rounded-xl" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}

// The view switch of a tab that holds several small ones. Same control the
// other split tabs use (Photos & Videos, Attendance).
function ViewSwitch({ items, value, onChange }) {
  return <SlidingTabs items={items} value={value} onChange={onChange} />;
}

// Ratings & Telemetry: the rating formula and the lap telemetry it is built
// from. Two tabs of one card each before.
function RatingsTab({ jumpView, jumpKey }) {
  const [view, setView] = useJumpView(jumpView, jumpKey, "ratings", "ratings");
  return (
    <div className="space-y-5">
      <ViewSwitch
        items={[
          { key: "ratings", label: "Ratings" },
          { key: "telemetry", label: "Telemetry" },
        ]}
        value={view}
        onChange={setView}
      />
      {view === "ratings" && <AdminRatings />}
      {view === "telemetry" && <AdminTelemetry />}
    </div>
  );
}

// Site texts: the public pages' own words and pictures, one view per page.
// Four tabs (Tracks, Race Info, Home FAQ, Privacy & app) and the social half of
// the old "Social & Live" before.
function SiteTexts({ jumpView, jumpKey }) {
  const [view, setView] = useJumpView(jumpView, jumpKey, "tracks", "site");
  // Another view unmounts the form on screen, unsaved edits and all.
  const ask = useAsk();
  return (
    <div className="space-y-5">
      <ViewSwitch
        items={[
          { key: "tracks", label: "Tracks" },
          { key: "raceinfo", label: "Race Info" },
          { key: "faq", label: "Home FAQ" },
          { key: "help", label: "Help" },
          { key: "social", label: "Social" },
          { key: "links", label: "Link previews" },
          { key: "privacy", label: "Privacy & app" },
          { key: "widgets", label: "Widgets" },
        ]}
        value={view}
        onChange={(v) => confirmLeave(ask).then((ok) => ok && setView(v))}
      />
      {view === "tracks" && <AdminTracks />}
      {view === "raceinfo" && <AdminRaceInfo />}
      {view === "faq" && <AdminWelcomeFaq />}
      {view === "help" && <AdminHelp />}
      {view === "social" && (
        <div className="space-y-4">
          <SocialAdmin />
          <AdminSocialFeed />
        </div>
      )}
      {view === "links" && <AdminLinkPreviews />}
      {view === "privacy" && <AdminPrivacy />}
      {view === "widgets" && <AdminWidgets />}
    </div>
  );
}

// Statistics: the numbers of the site, one view per subject.
function StatsTab({ jumpView, jumpKey }) {
  const [view, setView] = useJumpView(jumpView, jumpKey, "push", "stats");
  return (
    <div className="space-y-5">
      <ViewSwitch
        items={[
          { key: "push", label: "Notifications" },
          { key: "traffic", label: "Visitors" },
        ]}
        value={view}
        onChange={setView}
      />
      {view === "push" && <AdminPushStats />}
      {view === "traffic" && <TrafficAdmin />}
    </div>
  );
}

// System: how the site itself is doing, and what connects it to the outside.
// Health and Change PIN were tabs of their own; the Discord connections were
// spread over three others (components/AdminDiscordConnections.jsx).
function SystemTab({ jumpView, jumpKey, onJump }) {
  const [view, setView] = useJumpView(jumpView, jumpKey, "health", "system");
  return (
    <div className="space-y-5">
      <ViewSwitch
        items={[
          { key: "health", label: "Health & backups" },
          { key: "log", label: "Admin log" },
          { key: "wrapped", label: "Wrapped" },
          { key: "discord", label: "Discord" },
          { key: "access", label: "Admin PIN" },
        ]}
        value={view}
        onChange={setView}
      />
      {view === "health" && <AdminHealth />}
      {view === "log" && <AdminActivityLog />}
      {view === "wrapped" && <AdminWrappedViews />}
      {view === "discord" && <AdminDiscordConnections onJump={onJump} />}
      {view === "access" && <ChangePin />}
    </div>
  );
}

// WHICH series and season every scoped edit below applies to, and the two
// switches for them, in the page's own header row.
//
// This used to be a card of its own under the title: an icon, the words
// "Currently editing", the season in display type, and the switches off to the
// right. It said the same three things this row says, and cost a 90px band
// above every single tab for the privilege. What matters is that the answer is
// never off-screen and never ambiguous, not that it is large.
//
// Switching either one remounts the whole page (App keys on the season and the
// series). The tab survives that on its own (see `lastTab` below), so this row
// only has to point the selection somewhere else.
function AdminScope({ label = "Editing" }) {
  const { seasons, season, setSeason, current } = useSeason();
  const { seriesList, current: series, setSlug } = useSeries();
  if (!seasons?.length && seriesList.length <= 1) return null;
  const isActive = current?.isActive;
  const isPrivate = current?.isPublic === false;
  const ordered = [...(seasons || [])].sort((a, b) => b.number - a.number);
  return (
    // A row of its own on phones, where the two switches then split the width
    // between them rather than stepping down one per line. The word "Editing"
    // goes with them: on a narrow screen it costs a switch a third of its
    // width, and "Season 8 (active)" was never going to be read as anything
    // else.
    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
      <span className="hidden font-mono text-[10px] font-bold uppercase tracking-wider text-faint sm:inline">
        {label}
      </span>
      {seriesList.length > 1 && (
        <select
          aria-label="Series being edited"
          className="input w-auto min-w-0 flex-1 py-1.5 font-semibold sm:flex-none"
          value={series?.slug ?? ""}
          onChange={(e) => setSlug(e.target.value)}
        >
          {seriesList.map((s) => (
            <option key={s.id} value={s.slug}>
              {s.name}
              {s.isActive ? " (primary)" : s.isPublic === false ? " (private)" : ""}
            </option>
          ))}
        </select>
      )}
      <select
        aria-label="Season being edited"
        className="input w-auto min-w-0 flex-1 py-1.5 font-semibold sm:flex-none"
        value={season ?? ""}
        onChange={(e) => setSeason(Number(e.target.value))}
      >
        {ordered.map((s) => (
          <option key={s.id} value={s.number}>
            {s.name}
            {s.isActive ? " (active)" : ""}
          </option>
        ))}
      </select>
      {/* Whether what you are about to edit is the live season, an archive one
          or a private draft. The colour is the whole point of keeping it. */}
      {isActive ? (
        <span className="pill bg-emerald-500/15 text-ok">active</span>
      ) : isPrivate ? (
        <span className="pill bg-rose-500/15 text-rose-600">private</span>
      ) : (
        <span className="pill bg-amber-500/15 text-warn">archive</span>
      )}
    </div>
  );
}

// The tab the admin was last on. It lives outside the component because the
// page is REMOUNTED whenever the series or the season changes (App keys the
// page area on both) — from the row below, from the switcher in the nav bar,
// from a link — and a remount throws the tab away. Being dropped back on
// Seasons every time you point the admin at the other series is exactly what
// this avoids. A plain variable rather than storage on purpose: it belongs to
// this page load and must not still be there after a reload.
let lastTab = null;

// Rewrites the address bar's query without adding a history entry (and keeps the
// router's own history state, as the To do card's jump below already does).
//
// The admin is opened by LINKS that carry instructions in the query — a
// notification's /admin?tab=live&series=sunday&focus=training, the To do card's
// jumps — and the page reads them when it mounts. It also remounts on every
// switch of the series or the season, so a query that is left in the address is
// read again each time: ?series= dragged the admin straight back to the series
// in the link (the switchers looked dead), ?tab= re-opened the same tab whatever
// tab you had moved on to, and ?focus= scrolled the card into view again. What a
// link asked for is done once and then taken off.
function replaceQuery(params) {
  const q = params.toString();
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${q ? `?${q}` : ""}${window.location.hash}`);
}

// The pages a member without admin rights can have here, by the tab they are.
const MEMBER_DESKS = { racecontrol: "Race control", content: "Graphics" };

export default function Admin() {
  // Two ways in: the PIN admin token, or a designated Discord admin (their user
  // login already carries admin rights, so no PIN screen). A 401 from any admin
  // request forces the login view regardless.
  const { user } = useAuth();
  const isDiscordAdmin = !!user?.isAdmin;
  const [pinAuthed, setPinAuthed] = useState(!!getToken());
  const [unauthorized, setUnauthorized] = useState(false);
  const authed = !unauthorized && (pinAuthed || isDiscordAdmin);
  const [expired, setExpired] = useState(false);
  // Three ways the opening tab is decided, in this order: a one-shot hand-off
  // some panel left behind before it triggered a remount ("Schedule races"
  // jumping to Races & Events after switching the season; it goes first
  // because the address may still name the tab it was launched from, e.g.
  // ?tab=seasons), then ?tab=<id> from a link (the "new feedback" notification
  // points straight at a tab), and otherwise wherever the admin was.
  // (Read-only initializer: React may run it twice in dev StrictMode, so the
  // clean-up happens in the effect below, not here.)
  // Old tab names (from a notification sent before the tabs were merged, or a
  // tab remembered in this browser) resolve to the tab that took the job over,
  // at the right view — see TAB_ALIASES.
  const [opening] = useState(
    () =>
      resolveTab(sessionStorage.getItem("nabs_admin_tab")) ||
      resolveTab(new URLSearchParams(window.location.search).get("tab")) ||
      resolveTab(lastTab) ||
      // Races & Events: the calendar is what a race week starts from.
      { tab: "discord" }
  );
  const [tab, setTab] = useState(opening.tab);
  useEffect(() => {
    sessionStorage.removeItem("nabs_admin_tab");
  }, []);
  useEffect(() => {
    lastTab = tab;
  }, [tab]);
  // ?series=<slug> points the admin area at one series, the way ?tab= points it
  // at one section. The league runs a series per race server, so a link from a
  // notification has to say WHICH board it is about: the training card shows
  // the series being edited, and without this an alert about the Sunday board
  // would open a card that is still on Friday and looks empty.
  const { seriesList, current: editingSeries, setSlug: setEditingSeries } = useSeries();
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const wanted = params.get("series");
    if (!wanted || !seriesList.length) return;
    // One-shot (see replaceQuery): taken off the address before anything else,
    // because pointing the admin at the series remounts the page.
    params.delete("series");
    replaceQuery(params);
    if (!seriesList.some((s) => s.slug === wanted)) return;
    if (editingSeries?.slug === wanted) return;
    setEditingSeries(wanted);
  }, [seriesList, editingSeries?.slug, setEditingSeries]);
  // A ?tab= in the address names the tab the page opens on, and stays a link you
  // can reload or bookmark, so it follows the tab you are on rather than being
  // removed: the remount a series switch causes then reopens THIS tab, not the
  // one the notification named. Only where the address had one to begin with.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.has("tab") || params.get("tab") === tab) return;
    params.set("tab", tab);
    replaceQuery(params);
  }, [tab]);
  // Where a search hit sent us. Some tabs are split into views of their own, so
  // a hit can name one; `n` counts the jumps, because searching the SAME hit
  // twice has to land twice — a plain view string would be unchanged the second
  // time and the tab would sit wherever the admin had left it.
  const [jump, setJump] = useState(() => (opening.view ? { tab: opening.tab, view: opening.view, n: 1 } : null));
  // Bumped by the To do card to send the training card back to its question.
  const [trainingFocus, setTrainingFocus] = useState(0);
  // Every way off the open panel goes through here: the menu, a search hit, a
  // To do line, a link between tabs. A form with unsaved edits (Edit Results,
  // the site texts) has registered itself with utils/unsavedGuard.js, and the
  // admin is asked before the panel and its edits are thrown away.
  const ask = useAsk();
  function leaveThen(go) {
    confirmLeave(ask).then((ok) => ok && go());
  }
  function goTo(hit) {
    // Staying on the same tab without naming a view leaves the panel mounted,
    // so there is nothing to lose and nothing to ask.
    const stays = hit.tab === tab && !hit.view;
    const go = () => {
      setTab(hit.tab);
      setJump((j) => ({ tab: hit.tab, view: hit.view || null, n: (j?.n || 0) + 1 }));
    };
    if (stays) go();
    else leaveThen(go);
  }
  // Jump from an all-time search hit to the tab that edits it. A hit in another
  // season switches the global season first (which remounts the page, so the
  // target tab is stashed to survive it); a hit in the season already being
  // edited just changes the tab.
  function gotoInSeason(t, seasonNumber) {
    if (seasonNumber != null && seasonNumber !== season) {
      leaveThen(() => {
        sessionStorage.setItem("nabs_admin_tab", t);
        setSeason(seasonNumber);
      });
    } else {
      openTab(t);
    }
  }
  // Open a race-weekend tab ON a round: the To do card's "Import" on a round
  // that has no result. The round goes into the memory the round pickers share
  // (utils/sharedRound.js), so the tab opens on it, and the panel is remounted
  // even when it is the one already open, because a picker only reads that
  // memory when it mounts. A round of another season switches the season
  // first, which remounts the whole page anyway.
  const [panelKey, setPanelKey] = useState(0);
  function openRound(t, { raceId, seasonId, seasonNumber }) {
    leaveThen(() => {
      rememberRound(seasonId, raceId);
      if (seasonNumber != null && seasonNumber !== season) {
        sessionStorage.setItem("nabs_admin_tab", t);
        setSeason(seasonNumber);
        return;
      }
      setTab(t);
      setPanelKey((k) => k + 1);
    });
  }
  // Open a tab by any name it has had, optionally at one of its views.
  function openTab(id, view = null) {
    const r = resolveTab(id);
    if (r) goTo({ tab: r.tab, view: view || r.view || null });
  }
  const viewFor = (tabId) => (jump?.tab === tabId ? jump.view : null);
  const { season, setSeason } = useSeason();
  // Which shape the navigation takes: the folding list down the left side, or
  // the strip of tabs across the top. Remembered per browser.
  const [navMode, setNavMode] = useAdminNavMode();
  // Signed in and the page is up: fetch the other tabs' code in the background.
  useEffect(() => {
    if (authed) prefetchTabs();
  }, [authed]);

  // Leave the admin area. Clears the PIN token; a Discord admin stays signed in
  // to the site (their admin rights come from their account).
  function signOut() {
    setToken(null);
    window.location.href = "/";
  }

  // If any admin request reports an expired/invalid token, bounce to the login.
  useEffect(() => {
    const onUnauth = () => {
      setUnauthorized(true);
      setExpired(true);
    };
    window.addEventListener("nabs-admin-unauthorized", onUnauth);
    return () => window.removeEventListener("nabs-admin-unauthorized", onUnauth);
  }, []);

  // Race control and graphics members are not admins but get an admin area of
  // their own with only their page in it. Asked only for a signed-in non-admin.
  const [desks, setDesks] = useState(null);
  useEffect(() => {
    if (authed || !user?.discordId) {
      setDesks([]);
      return undefined;
    }
    let alive = true;
    Promise.all([
      api.raceControlMe().then((r) => !!r?.canPair).catch(() => false),
      api.graphicsMe().then((r) => !!r?.allowed).catch(() => false),
    ]).then(([rc, graphics]) => {
      if (alive) setDesks([...(rc ? ["racecontrol"] : []), ...(graphics ? ["content"] : [])]);
    });
    return () => {
      alive = false;
    };
  }, [authed, user?.discordId]);

  if (!authed && user?.discordId && desks === null) return <TabSkeleton />;
  if (!authed && desks?.length) {
    const desk = desks.includes(tab) ? tab : desks[0];
    return (
      <div className="content-in">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 sm:mb-6">
          <PageHeader eyebrow="League Office" title={MEMBER_DESKS[desk]} />
          {desk === "content" && <AdminScope label="Showing" />}
        </div>
        {desks.length > 1 && (
          <div className="mb-5">
            <SlidingTabs items={desks.map((k) => ({ key: k, label: MEMBER_DESKS[k] }))} value={desk} onChange={setTab} />
          </div>
        )}
        <Suspense fallback={<TabSkeleton />}>
          {desk === "content" ? <AdminContent readOnly /> : <RaceControlDesk />}
        </Suspense>
      </div>
    );
  }

  if (!authed)
    return (
      <Login
        expired={expired}
        onSuccess={() => {
          setExpired(false);
          setUnauthorized(false);
          setPinAuthed(true);
        }}
      />
    );

  return (
    <div className="content-in">
      {/* One row for everything that is true of the whole page: what is being
          edited, where the menu sits, and the way out.
          Below lg the row is rearranged to get the panel onto the first screen
          of a phone: Sign out moves up beside the title (which steps down a
          size and drops its eyebrow to make room), the menu toggle goes, and
          only the season switch gets a line of its own. The wrapper
          round the title dissolves from lg up (lg:contents), so a computer
          gets exactly the one row it always had. */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 sm:mb-6">
        <div className="w-full lg:contents">
          <PageHeader
            // The eyebrow is a nicety a phone cannot afford here: a hidden span
            // leaves its line with no height at all.
            eyebrow={<span className="hidden sm:inline">League Office</span>}
            title="Admin"
            rightInline
            right={
              <button className="btn-secondary shrink-0 lg:hidden" onClick={signOut}>
                Sign out
              </button>
            }
          />
        </div>
        <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 lg:w-auto">
          <AdminScope />
          {/* Same twenty-one tabs either way; this only says where they are.
              Phones and tablets always get the folded menu (see AdminNav), so
              the choice only exists where it changes something. */}
          <span className="hidden lg:contents">
            <AdminNavToggle mode={navMode} onChange={setNavMode} />
            <button className="btn-secondary" onClick={signOut}>
              Sign out
            </button>
          </span>
        </div>
      </div>

      {/* Above the tabs on purpose: it is the way in for anyone who does not
          already know which of the five menus below holds the thing they came
          for. */}
      <AdminSearch onGo={goTo} onGoData={gotoInSeason} />

      {/* The season change, the moment there is one to do: straight into the
          guide (Seasons tab), remounted so it opens on the step it is at. */}
      {editingSeries?.kind !== "event" && (
        <AdminSeasonBanner
          onOpen={() =>
            leaveThen(() => {
              setTab("seasons");
              setPanelKey((k) => k + 1);
            })
          }
        />
      )}

      <TodoCard
        onPick={openTab}
        onPickInSeason={gotoInSeason}
        onOpenRound={openRound}
        onReset={(slug) => leaveThen(() => {
          // The question belongs to one series' board: point the admin area at
          // it, open the tab, and let the training card scroll itself into view
          // (it looks for ?focus=training when it mounts; the key remounts it
          // if the tab was already open).
          const url = new URL(window.location.href);
          url.searchParams.set("tab", "live");
          url.searchParams.set("focus", "training");
          if (slug) url.searchParams.set("series", slug);
          window.history.replaceState(window.history.state, "", url);
          if (slug && editingSeries?.slug !== slug) setEditingSeries(slug);
          setTab("live");
          setTrainingFocus((n) => n + 1);
        })}
      />

      {/* One wrapper for both shapes, and only its CLASSES change between them:
          the panel below is the same element in either layout, so switching the
          navigation does not remount twenty-one panels (and refetch everything
          they hold) just to move a menu. The rail column is 15rem from lg up;
          below that the grid is a single column and the rail sits on top of the
          panel as its own folded-away line. */}
      <div
        className={
          navMode === NAV_RAIL
            ? "grid grid-cols-1 items-start gap-x-6 lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[17rem_minmax(0,1fr)]"
            : ""
        }
      >
        <AdminNav mode={navMode} tab={tab} onPick={(t) => (t === tab ? setTab(t) : leaveThen(() => setTab(t)))} />

        {/* Keyed on the tab: all 21 panels fade in on switch instead of snapping.
            One wrapper rather than 22 edits, and it means any tab added later is
            animated by default. */}
        <div key={`${tab}:${panelKey}`} className="content-in min-h-[70vh] min-w-0">
          <Suspense fallback={<TabSkeleton />}>
          {tab === "seasons" && (
            <Seasons
              // One click from a season row to its race calendar: select that
              // season in the global switcher, then jump to the Races tab.
              gotoRaces={(s) => {
                sessionStorage.setItem("nabs_admin_tab", "discord");
                setSeason(s.number); // remounts the page; the tab survives above
              }}
              gotoInSeason={gotoInSeason}
            />
          )}
          {tab === "teams" && <Teams />}
          {/* A committed import can settle an overdue round on the To do card. */}
          {tab === "import" && <AdminImport onCommitted={() => window.dispatchEvent(new Event(TODO_CHANGED_EVENT))} />}
          {tab === "edit" && <EditResults />}
          {tab === "content" && <AdminContent jumpView={viewFor("content")} jumpKey={jump?.n} />}
          {tab === "photos" && <AdminMedia jumpView={viewFor("photos")} jumpKey={jump?.n} />}
          {tab === "ratings" && <RatingsTab jumpView={viewFor("ratings")} jumpKey={jump?.n} />}
          {tab === "discord" && <DiscordEvents onJump={openTab} />}
          {tab === "market" && <MarketAdmin />}
          {tab === "drivers" && <Drivers />}
          {tab === "transfers" && <AdminTransfers />}
          {tab === "teamsignups" && <AdminTeamSignups />}
          {tab === "members" && <AdminMembers />}
          {tab === "racecontrol" && <RaceControlDesk />}
          {tab === "reports" && <AdminReports />}
          {tab === "feedback" && <AdminFeedback />}
          {tab === "tokens" && <AdminTokens jumpView={viewFor("tokens")} jumpKey={jump?.n} />}
          {tab === "notify" && <AdminNotifications />}
          {tab === "live" && (
            <div className="space-y-4">
              <LiveLinksAdmin />
              <LiveServersAdmin />
              <TrainingBestLapsAdmin key={trainingFocus} />
            </div>
          )}
          {tab === "attendance" && <AdminAttendance jumpView={viewFor("attendance")} jumpKey={jump?.n} />}
          {tab === "site" && <SiteTexts jumpView={viewFor("site")} jumpKey={jump?.n} />}
          {tab === "downloads" && <AdminDownloads />}
          {tab === "stats" && <StatsTab jumpView={viewFor("stats")} jumpKey={jump?.n} />}
          {tab === "system" && <SystemTab jumpView={viewFor("system")} jumpKey={jump?.n} onJump={openTab} />}
          </Suspense>
        </div>
      </div>
    </div>
  );
}

// --- DRIVER MARKET (admin override) ----------------------------------------
function MarketAdmin() {
  const market = useApi(useCallback(() => api.market(), []));
  // Full takeover record (completed races included) — read-only history.
  const history = useApi(useCallback(() => api.adminMarketHistory(), []));
  const { data: teams } = useApi(useCallback(() => api.teams(), []));
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  const reserves = (teams || [])
    .filter((t) => t.tier === 0)
    .flatMap((t) => t.drivers.map((d) => ({ id: d.id, name: d.name })));
  // Everyone who HAS a seat to give up, for the manual entry below.
  const seated = (teams || [])
    .filter((t) => t.tier === 1 || t.tier === 2)
    .flatMap((t) => t.drivers.map((d) => ({ id: d.id, name: d.name, team: t.name })))
    .sort((a, b) => a.name.localeCompare(b.name));
  const upcoming = market.data?.races || [];
  const [manual, setManual] = useState({ raceId: "", driverId: "", filledById: "" });
  const announce = useApi(useCallback(() => api.adminMarketAnnounceState(), []));

  async function act(key, fn) {
    setError(null);
    setBusy(key);
    try {
      await fn();
      await Promise.all([market.reload(), history.reload()]);
      window.dispatchEvent(new Event(MARKET_CHANGED_EVENT)); // nav badge
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  }

  if (market.loading) return <div className="text-sm text-light">Loading…</div>;
  if (market.error) return <ErrorBox message={market.error} />;

  const races = (market.data?.races || []).filter((r) => r.offers.length > 0);

  return (
    <div className="space-y-5">
      <div className="card p-5">
        <CardHead eyebrow="Driver Market" title="Seat offers" />
        <p className="text-sm text-light">
          Override who fills an offered seat, e.g. to keep a weak reserve out of a Tier-1 car. You can
          assign any reserve, clear the pick, or remove an offer entirely.
        </p>
      </div>

      {error && <Notice kind="error">{error}</Notice>}

      {/* The one button that chases people. Deliberately a button and not an
          automatic trigger — see the route for why. */}
      <div className="card p-5">
        <CardHead eyebrow="Driver Market" title="Tell the reserves" />
        <p className="text-sm text-light">
          Points every reserve driver at the seats that are going begging: a count beside Attendance in the nav bar,
          a line above the bottom of the sign-up page, and a ring around the free seats. It stops for each of them as
          soon as they have looked or put their hand up. Nothing happens on its own, so a seat can sit open while you
          sort something out. Press it again to chase the same seat a second time.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            className="btn-primary"
            disabled={busy === "announce" || !(announce.data?.openCount > 0)}
            onClick={() =>
              act("announce", async () => {
                await api.adminMarketAnnounce();
                await announce.reload();
              })
            }
          >
            {busy === "announce" ? "Sending…" : "Tell the reserves"}
          </button>
          <span className="text-sm text-medium">
            {announce.loading
              ? "…"
              : announce.data?.openCount > 0
                ? `${announce.data.openCount} seat${announce.data.openCount === 1 ? "" : "s"} open, ${announce.data.announcedCount} of them announced`
                : "No seat is open right now."}
          </span>
        </div>
      </div>

      {/* Deals struck somewhere else. Most swaps are agreed on Discord in two
          messages, and asking both drivers to repeat the whole thing here is
          how the entry list and the actual grid drift apart. */}
      <div className="card p-5">
        <CardHead eyebrow="Driver Market" title="Enter a swap agreed elsewhere" />
        <p className="text-sm text-light">
          Write down what was arranged on Discord. The seat is filed exactly as if the driver had offered it here:
          they go down as declined, the reserve goes down as accepted, and the takeover shows in the record and in
          the result import. Leave the reserve empty to just put the seat on the market.
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <select
            aria-label="Which race"
            className="input"
            value={manual.raceId}
            onChange={(e) => setManual({ ...manual, raceId: e.target.value })}
          >
            <option value="">Which race?</option>
            {upcoming.map((r) => (
              <option key={r.id} value={r.id}>
                R{r.number} {r.track}
              </option>
            ))}
          </select>
          <select
            aria-label="Whose seat"
            className="input"
            value={manual.driverId}
            onChange={(e) => setManual({ ...manual, driverId: e.target.value })}
          >
            <option value="">Whose seat?</option>
            {seated.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.team})
              </option>
            ))}
          </select>
          <select
            aria-label="Who takes it"
            className="input"
            value={manual.filledById}
            onChange={(e) => setManual({ ...manual, filledById: e.target.value })}
          >
            <option value="">Who takes it? (optional)</option>
            {reserves.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </div>
        <button
          className="btn-primary mt-3"
          disabled={!manual.raceId || !manual.driverId || busy === "manual"}
          onClick={() =>
            act("manual", async () => {
              await api.adminCreateOffer({
                raceId: manual.raceId,
                driverId: manual.driverId,
                filledById: manual.filledById || null,
              });
              setManual({ raceId: "", driverId: "", filledById: "" });
            })
          }
        >
          {busy === "manual" ? "Saving…" : "Enter this swap"}
        </button>
      </div>

      {races.length === 0 && (
        <div className="card p-8 text-center text-medium">No open seat offers right now.</div>
      )}

      {races.map((race) => (
        <div key={race.id} className="card overflow-hidden">
          <div className="border-b border-border bg-surface2 px-5 py-3 font-display text-lg font-extrabold uppercase tracking-tight text-dark">
            R{race.number} · {race.track}
          </div>
          <div className="space-y-4 p-5">
            {race.offers.map((offer) => (
              <OfferAdminRow
                key={offer.id}
                offer={offer}
                reserves={reserves}
                busy={busy}
                onAssign={(driverId) =>
                  act(`assign:${offer.id}`, () => api.adminAssignSeat(offer.id, driverId))
                }
                onDelete={() => act(`del:${offer.id}`, () => api.adminDeleteOffer(offer.id))}
              />
            ))}
          </div>
        </div>
      ))}

      {/* --- takeover record ------------------------------------------------ */}
      <div className="card p-5">
        <CardHead eyebrow="Driver Market" title="Takeover history" />
        <p className="text-sm text-light">
          Every seat offer of this season, race by race, completed rounds included, so you can always trace
          who stood in for whom. &ldquo;In the result&rdquo; means the stored race result actually carries the
          takeover (the reserve scored for that team); if it says &ldquo;not in the result&rdquo;, check the
          round&rsquo;s results in Edit Results.
        </p>
        {history.loading && <p className="mt-3 text-sm text-light">Loading…</p>}
        {history.error && <div className="mt-3"><ErrorBox message={history.error} /></div>}
        {history.data && (history.data.races || []).length === 0 && (
          <p className="mt-3 text-sm text-faint">No seat offers in this season yet.</p>
        )}
        {(history.data?.races || []).map((race) => (
          <div key={race.id} className="mt-4 first:mt-3">
            <div className="mb-1.5 flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-wider text-medium">
              R{race.number} · {race.track}
              {race.isCompleted && <span className="pill bg-surface2 text-[10px] text-light">done</span>}
            </div>
            <ul className="divide-y divide-border border-t border-border">
              {race.offers.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                  <span className="min-w-0 font-semibold text-dark">
                    {o.filledBy ? o.filledBy.name : NO_VALUE}
                  </span>
                  <span className="text-light">
                    {o.filledBy ? "took over" : "no taker for"} the {o.team.name} seat of {o.offeredBy.name}
                  </span>
                  <span className="ml-auto flex items-center gap-1.5">
                    {o.confirmedInResult === true && (
                      <span className="pill bg-emerald-500/15 font-mono text-[10px] font-bold uppercase text-ok">in the result</span>
                    )}
                    {o.confirmedInResult === false && (
                      <span className="pill bg-amber-500/15 font-mono text-[10px] font-bold uppercase text-warn">not in the result</span>
                    )}
                    {o.confirmedInResult === null && o.status === "FILLED" && (
                      <span className="pill bg-surface2 font-mono text-[10px] font-bold uppercase text-light">agreed · race pending</span>
                    )}
                    {o.confirmedInResult === null && o.status !== "FILLED" && (
                      <span className="pill bg-surface2 font-mono text-[10px] font-bold uppercase text-light">
                        {race.isCompleted ? "stayed unfilled" : "open"}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

function OfferAdminRow({ offer, reserves, busy, onAssign, onDelete }) {
  const [sel, setSel] = useState(offer.filledBy?.driverId || "");
  // The one state that is actually work: a seat still open that somebody has
  // put their hand up for. An open seat nobody wants is not waiting on anyone,
  // and a filled one is done. Same rule as the count behind the tab's badge.
  const waiting = offer.status !== "FILLED" && offer.interests.length > 0;
  return (
    <div className={`rounded-xl border p-4 ${waiting ? "border-warn/50 bg-amber-500/5" : "border-border"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold text-dark">
          {offer.team.name}
          <span className="ml-1 text-sm font-normal text-light">· seat of {offer.offeredBy.name}</span>
        </div>
        {offer.status === "FILLED" ? (
          <span className="pill bg-emerald-500/15 text-ok">Filled · {offer.filledBy.name}</span>
        ) : waiting ? (
          <span className="pill bg-amber-500/15 font-bold text-warn">
            <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-warn align-middle" />
            Waiting on you
          </span>
        ) : (
          <span className="pill bg-surface2 text-light">Open, nobody interested yet</span>
        )}
      </div>

      {offer.interests.length > 0 && (
        <div className="mt-2 text-sm text-medium">
          Interested: {offer.interests.map((i) => i.name).join(", ")}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <select
          aria-label={`Reserve to assign to the ${offer.team.name} seat`}
          className="input max-w-[14rem] py-1.5 text-sm"
          value={sel}
          onChange={(e) => setSel(e.target.value)}
        >
          <option value="">Choose a reserve…</option>
          {reserves.map((r) => (
            <option key={r.id} value={r.id}>{r.name}</option>
          ))}
        </select>
        <button
          className="btn-primary"
          disabled={!sel || busy === `assign:${offer.id}`}
          onClick={() => onAssign(sel)}
        >
          Assign
        </button>
        {offer.status === "FILLED" && (
          <button
            className="btn-secondary"
            disabled={busy === `assign:${offer.id}`}
            onClick={() => onAssign(null)}
          >
            Clear pick
          </button>
        )}
        <button
          className="transition text-sm font-semibold text-link hover:underline disabled:opacity-50"
          disabled={busy === `del:${offer.id}`}
          onClick={onDelete}
        >
          Remove offer
        </button>
      </div>
    </div>
  );
}

// --- TRAFFIC ---------------------------------------------------------------
// The pages of one day, opened under its row in the visitor list.
function TrafficDayPages({ day }) {
  const { data, loading, error, reload } = useApi(useCallback(() => api.adminTrafficDay(day), [day]));
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (loading || !data) return <p className="py-2 text-xs text-light">Loading…</p>;
  if (data.pageCount === 0) return <p className="py-2 text-xs text-faint">No pages counted on this day.</p>;
  const rest = data.pageCount - data.pages.length;
  return (
    <>
      <p className="font-mono text-[11px] text-light">
        {data.pageCount} different {data.pageCount === 1 ? "page" : "pages"}
        {rest > 0 && `, the top ${data.pages.length} listed`}
      </p>
      <ul className="mt-1 max-h-72 divide-y divide-border overflow-y-auto pr-2">
        {data.pages.map((p) => (
          <li key={p.path} className="flex items-start justify-between gap-3 py-1.5">
            <span className="min-w-0 break-all font-mono text-xs text-dark">{p.path}</span>
            <span className="shrink-0 font-mono text-xs tabular-nums text-medium">{p.views}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

// The self-hosted visit counter: page views + anonymous daily-unique visitors
// (see backend lib/traffic.js for the privacy story — no cookies, no service).
function TrafficAdmin() {
  const { data, loading, error, reload } = useApi(useCallback(() => api.adminTraffic(), []));
  const [openDay, setOpenDay] = useState(null);

  const Tile = ({ label, views, visitors }) => (
    <div className="rounded-xl border border-border p-4">
      <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-light">{label}</div>
      <div className="mt-1 font-display text-3xl font-black tabular-nums text-dark">{visitors}</div>
      <div className="font-mono text-[11px] text-light">visitors · {views} page views</div>
    </div>
  );

  const maxDay = Math.max(1, ...(data?.days || []).map((d) => d.views));
  // Noon rather than midnight: these are date-only day buckets, and midnight
  // lands on the previous day for viewers west of UTC.
  const fmtDay = (iso) => fmtRaceDate(`${iso}T12:00:00Z`);

  return (
    <div className="space-y-5">
      <div className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardHead eyebrow="Traffic" title="Who's visiting" />
          <button className="btn-secondary py-1.5 text-sm" onClick={reload}>Refresh</button>
        </div>
        <p className="text-sm text-light">
          Counted on the site itself: no cookies, no external service, nothing personal stored. A visitor is an
          anonymous marker that resets every day, so people are counted once per day but can never be tracked
          across days. Bots and the admin area don&rsquo;t count.
        </p>
      </div>

      {error && <ErrorBox message={error} />}
      {loading && <div className="card p-8 text-center text-sm text-light">Counting…</div>}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile label="Today" views={data.views.today} visitors={data.visitors.today} />
            <Tile label="Last 7 days" views={data.views.last7} visitors={data.visitors.last7} />
            <Tile label="Last 30 days" views={data.views.last30} visitors={data.visitors.last30} />
            <Tile label="All-time" views={data.views.total} visitors={data.visitors.total} />
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <div className="card min-w-0 p-5">
              <CardHead eyebrow="Traffic" title="Last 14 days" />
              {data.days.length === 0 ? (
                <p className="text-sm text-faint">Nothing counted yet. Numbers appear with the first visit.</p>
              ) : (
                <ul className="space-y-0.5">
                  {data.days.map((d) => (
                    <li key={d.day}>
                      <button
                        type="button"
                        aria-expanded={openDay === d.day}
                        onClick={() => setOpenDay(openDay === d.day ? null : d.day)}
                        className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-surface2 sm:gap-3 sm:py-1"
                      >
                        <ChevronRight
                          aria-hidden="true"
                          className={`h-3.5 w-3.5 shrink-0 text-light transition-transform ${openDay === d.day ? "rotate-90" : ""}`}
                        />
                        <span className="w-24 shrink-0 font-mono text-xs text-light">{fmtDay(d.day)}</span>
                        <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface2">
                          <span className="block h-full rounded-full bg-brand" style={{ width: `${Math.max(3, (d.views / maxDay) * 100)}%` }} />
                        </span>
                        <span className="w-24 shrink-0 text-right font-mono text-xs tabular-nums text-medium">
                          {d.visitors} · {d.views}
                        </span>
                      </button>
                      {openDay === d.day && (
                        <div className="mb-2 mt-1 rounded-lg border border-border p-3">
                          <TrafficDayPages day={d.day} />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 font-mono text-[10px] uppercase tracking-wider text-faint">visitors · page views. Click a day for its pages.</p>
            </div>

            <div className="card min-w-0 p-5">
              <CardHead eyebrow="Traffic" title="Most visited (30 days)" />
              {data.topPages.length === 0 ? (
                <p className="text-sm text-faint">Nothing counted yet.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {data.topPages.map((p) => (
                    <li key={p.path} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                      <span className="min-w-0 truncate font-mono text-xs text-dark">{p.path}</span>
                      <span className="shrink-0 font-mono text-xs tabular-nums text-medium">{p.views}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// --- SOCIAL LINKS ----------------------------------------------------------
function SocialAdmin() {
  const { data, loading, error, reload } = useApi(useCallback(() => api.getSocial(), []));
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState(null);
  // The links as loaded or last stored (see utils/unsavedGuard.js).
  const [stored, setStored] = useState(null);

  useEffect(() => {
    if (data) {
      setForm(data);
      setStored(data);
    }
  }, [data]);
  const dirty = !!form && !!stored && JSON.stringify(form) !== JSON.stringify(stored);
  useUnsavedGuard(dirty, "Social links");

  // Error first. `form` is derived from `data`, so a failed read leaves it null
  // forever — with the loading guard on top, the panel sat on "Loading…" for
  // good and the ErrorBox below was unreachable.
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (loading || !form) return <div className="text-sm text-light">Loading…</div>;

  async function save() {
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      const res = await api.setSocial(form);
      setForm(res);
      setStored(res);
      setSaved(true);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card space-y-5 p-5">
      <CardHead eyebrow="Site" title="Social links" />
      <p className="text-sm text-light">
        Paste each profile or invite URL. Empty fields are simply hidden. The Discord link also
        powers the “Join Discord” button in the top bar.
      </p>

      {err && <Notice kind="error">{err}</Notice>}
      {saved && <Notice kind="success">Saved.</Notice>}
      <div className="grid gap-4 sm:grid-cols-2">
        {SOCIAL_META.map((m) => (
          <Field key={m.key} label={m.label} tone="plain">
            <input
              className="input"
              placeholder="https://…"
              value={form[m.key] || ""}
              onChange={(e) => setForm((f) => ({ ...f, [m.key]: e.target.value }))}
            />
          </Field>
        ))}
      </div>

      {/* Lives here rather than in a settings tab of its own because it belongs
          with the Discord link: both feed the newcomer page's headline numbers.
          It cannot be worked out from the data — the archived seasons carry no
          dates at all, so the earliest race the site knows about is months old
          while the league is years old. */}
      <Field
        className="border-t border-border pt-4"
        label="Racing since (year)"
        tone="plain"
        hint={<>Shown on the front page as “N years of racing”. Leave empty to hide that tile.</>}
      >
        <input
          className="input sm:max-w-[12rem]"
          inputMode="numeric"
          placeholder="e.g. 2023"
          value={form.since ?? ""}
          onChange={(e) => setForm((f) => ({ ...f, since: e.target.value.replace(/\D/g, "").slice(0, 4) }))}
        />
      </Field>

      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" onClick={save} disabled={busy}>
          {busy ? "Saving…" : "Save links"}
        </button>
        <UnsavedHint dirty={dirty} />
      </div>
    </div>
  );
}

// --- LIVE TIMING LINKS -----------------------------------------------------
// The two external buttons on the Live page: the server manager's own live
// timing page, and a Content Manager "join" deep link for the running server.
function LiveLinksAdmin() {
  // Per series, like the server assignment below it. Which one is being edited
  // is the series in the bar at the top of the admin, and it is written into
  // the text so nobody sets the GT stream on the F1 page by accident.
  const { current: series } = useSeries();
  const { data, loading, error, reload } = useApi(useCallback(() => api.getLiveLinks(), []));
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState(null);

  useEffect(() => {
    if (data) {
      setForm({
        liveTimingUrl: data.liveTimingUrl || "",
        cmJoinUrl: data.cmJoinUrl || "",
        streamUrl: data.streamUrl || "",
      });
    }
  }, [data]);

  // Error first — see the note on the Social panel above.
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (loading || !form) return <div className="card p-5 text-sm text-light">Loading…</div>;

  async function save() {
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      const res = await api.setLiveLinks(form);
      setForm({
        liveTimingUrl: res.liveTimingUrl || "",
        cmJoinUrl: res.cmJoinUrl || "",
        streamUrl: res.streamUrl || "",
      });
      setSaved(true);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card space-y-5 p-5">
      <CardHead eyebrow="Live Timing" title="Buttons & stream" />
      <p className="text-sm text-light">
        The two buttons and the stream on{" "}
        <b className="text-dark">{series?.name ? `${series.name}'s` : "this series'"}</b> Live page.
      </p>
      <HelpNote label="Leaving a field blank">
        <ul className="list-disc space-y-1 pl-5">
          <li>Live-timing URL: falls back to the server manager default.</li>
          <li>Content Manager link: the button stays hidden until a race is up.</li>
          <li>Stream: no player when nobody is broadcasting.</li>
          <li>Every series has its own, so the other league keeps whatever it has.</li>
        </ul>
      </HelpNote>
      {err && <Notice kind="error">{err}</Notice>}
      {saved && <Notice kind="success">Saved.</Notice>}
      <div className="space-y-4">
        <Field
          label="Full live timing URL"
          tone="plain"
          hint={
            <>
              The server manager&rsquo;s own live-timing page. Default:{" "}
              <span className="font-mono">{data.defaults?.liveTimingUrl}</span>
            </>
          }
        >
          <input
            className="input"
            placeholder={data.defaults?.liveTimingUrl || "https://…/live-timing"}
            value={form.liveTimingUrl}
            onChange={(e) => setForm((f) => ({ ...f, liveTimingUrl: e.target.value }))}
          />
        </Field>
        <Field
          label="Join in Content Manager (deep link)"
          tone="plain"
          hint={
            <>
              The one-click Content Manager join link for the running server (from CM: right-click the server &rarr;
              &ldquo;Copy direct join link&rdquo;). Hidden while empty.
            </>
          }
        >
          <input
            className="input"
            placeholder="acstuff.ru/s/q:race/online/join?ip=…&httpPort=…"
            value={form.cmJoinUrl}
            onChange={(e) => setForm((f) => ({ ...f, cmJoinUrl: e.target.value }))}
          />
        </Field>
        <Field
          label="Stream (YouTube or Twitch)"
          tone="plain"
          hint={
            <>
              Paste the ordinary share link. A Twitch channel address keeps working every race night; a YouTube
              link points at one broadcast, so it needs re-pasting each time (unless you use the{" "}
              <span className="font-mono">youtube.com/channel/&hellip;/live</span> form). The player appears above
              the track map and only loads once a viewer presses play. Blank = no player.
            </>
          }
        >
          <input
            className="input"
            placeholder="twitch.tv/yourchannel  ·  youtube.com/watch?v=…"
            value={form.streamUrl}
            onChange={(e) => setForm((f) => ({ ...f, streamUrl: e.target.value }))}
          />
        </Field>
      </div>
      <button className="btn-primary" onClick={save} disabled={busy}>
        {busy ? "Saving…" : "Save links"}
      </button>
    </div>
  );
}

// --- LIVE RACE SERVERS ------------------------------------------------------
// The league runs more than one race server; this picks which one each SERIES'
// live page follows. Viewers pick the change up on their next reload.
function LiveServersAdmin() {
  const { data, loading, error, reload } = useApi(useCallback(() => api.getLiveServers(), []));
  const [map, setMap] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState(null);

  useEffect(() => {
    if (data) setMap(data.map || {});
  }, [data]);

  // Error first — see the note on the Social panel above.
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (loading || !map) return <div className="card p-5 text-sm text-light">Loading…</div>;

  async function save() {
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      const res = await api.setLiveServers(map);
      setMap(res.map || {});
      setSaved(true);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card space-y-5 p-5">
      <CardHead eyebrow="Live Timing" title="Race server per series" />
      <p className="text-sm text-light">Which race server each series&rsquo; Live page opens on.</p>
      <HelpNote label="How it works">
        <ul className="list-disc space-y-1 pl-5">
          <li>Open Live pages pick a change up on their next reload.</li>
          <li>
            Visitors can still switch to the other server on the Live page. The choice is not remembered between
            visits.
          </li>
          <li>
            <b className="text-dark">Only this server</b> removes that switch: the series shows its own board and
            nothing else.
          </li>
          <li>
            <b className="text-dark">No live server</b> is for a series that races somewhere else: its Live page shows
            no board, and no server restart asks to keep practice times for it.
          </li>
        </ul>
      </HelpNote>
      {err && <Notice kind="error">{err}</Notice>}
      {saved && <Notice kind="success">Saved.</Notice>}
      <div className="space-y-3">
        {(data.series || []).map((s) => {
          const entry = map[s.slug] || {};
          const key = entry.key || data.defaultKey;
          const only = !!entry.only;
          const off = !!entry.off;
          const set = (patch) => setMap((m) => ({ ...m, [s.slug]: { key, only, off, ...patch } }));
          return (
            <div key={s.slug} className="flex flex-wrap items-center gap-3">
              <span className="w-48 truncate text-sm font-semibold text-dark">{s.name}</span>
              <select
                aria-label={`Race server for ${s.name}`}
                className="input max-w-xs"
                value={off ? "off" : key}
                onChange={(e) =>
                  e.target.value === "off" ? set({ off: true, only: false }) : set({ key: e.target.value, off: false })
                }
              >
                {(data.servers || []).map((srv) => (
                  <option key={srv.key} value={srv.key}>
                    {srv.name} ({srv.origin.replace(/^https?:\/\//, "")})
                  </option>
                ))}
                <option value="off">No live server</option>
              </select>
              {!off && (
                <label
                  className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-medium"
                  title={`Hides the server switch on ${s.name}'s Live page, so visitors only ever see this board`}
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={only}
                    onChange={(e) => set({ only: e.target.checked })}
                  />
                  Only this server
                </label>
              )}
            </div>
          );
        })}
      </div>
      <button className="btn-primary" onClick={save} disabled={busy}>
        {busy ? "Saving…" : "Save servers"}
      </button>
    </div>
  );
}

// What is waiting, in words, with a way to each of it.
//
// The dot beside the profile picture says there is work. It used to stop there:
// an admin followed it in, and the thing it was about was folded away inside a
// group in the side rail, so the honest answer to "where do I go" was "open the
// five menus and look". This is the answer written down. It is not there at all
// when nothing is waiting, which is most of the time.
//
// It is also where the admin alerts went when they left the bell: a server
// reset to answer, a raised hand, a seat given back. In the bell they read as
// news and stayed there after the job was done; here each one is a line with
// the button that does it, and it is gone once it is done. The counts come
// from the dot's own poll (useAdminAttention); the detail from /admin/todo,
// read when the page opens and again whenever a piece of work is finished.
export const TODO_CHANGED_EVENT = "nabs-todo-changed";
const TODO_REFRESH_EVENTS = [TODO_CHANGED_EVENT, MARKET_CHANGED_EVENT, "nabs:members-changed", "nabs-feedback-changed"];

function ago(iso) {
  const s = Math.max(0, (Date.now() - Date.parse(iso || "")) / 1000);
  if (!Number.isFinite(s)) return "";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

// `more` is a second, quieter way to deal with the line ({ label, onAction }).
function TodoRow({ icon: Icon, title, detail, action, onAction, more }) {
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface2 text-medium" aria-hidden="true"><Icon className="h-4 w-4" /></span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-dark">{title}</p>
        {detail && <p className="mt-0.5 text-xs text-light">{detail}</p>}
      </div>
      <div className="flex shrink-0 flex-col items-stretch gap-1.5 sm:flex-row sm:items-center">
        {more && <button type="button" className="px-2 py-1 text-xs font-semibold text-link hover:underline" onClick={more.onAction}>{more.label}</button>}
        <button type="button" className="btn-secondary px-3 py-1.5 text-xs" onClick={onAction}>{action}</button>
      </div>
    </li>
  );
}

function TodoCard({ onPick, onPickInSeason, onOpenRound, onReset }) {
  const { parts } = useAdminAttention();
  const navigate = useNavigate();
  const todo = useApi(useCallback(() => api.adminTodo(), []));
  const reload = todo.reload;
  useEffect(() => {
    for (const ev of TODO_REFRESH_EVENTS) window.addEventListener(ev, reload);
    return () => { for (const ev of TODO_REFRESH_EVENTS) window.removeEventListener(ev, reload); };
  }, [reload]);
  const resets = todo.data?.resets || [];
  const requests = todo.data?.requests || [];
  const givenBack = todo.data?.givenBack || [];
  const overdue = todo.data?.overdue || [];
  const newDrivers = todo.data?.newDrivers || [];
  const count = (key) => parts.find((p) => p.key === key)?.n || 0;
  // Logins without a driver, less the ones already listed by name for having
  // asked to race: the same person should not be two lines. A newcomer who
  // signed themselves up has a driver, so they are in neither number and get
  // lines of their own below.
  const quietLogins = Math.max(0, count("members") - requests.length);

  const rows = [];
  // A round that was run and has no result: first, since until it is in the
  // standings, the race recap and every poster of the week are waiting on it.
  // Either it gets imported, or it did not happen that night and is moved.
  for (const o of overdue) {
    const when = fmtDateShort(o.date);
    rows.push(
      <TodoRow key={`overdue-${o.raceId}`} icon={CalendarClock} action="Import"
        title={`${o.number != null ? `R${o.number}` : "Round"} ${o.track}${when ? ` · ${when}` : ""} has no result`}
        detail="Its date is more than 12 hours past. Import the result, or move the round if it was not run that night."
        onAction={() => onOpenRound("import", o)}
        more={{ label: "Reschedule", onAction: () => onPickInSeason("discord", o.seasonNumber) }} />
    );
  }
  for (const r of resets) {
    const where = r.layout ? `${r.track} · ${r.layout}` : r.track || "the track";
    const why = r.raceNight ? "the server moved on to race night" : r.trackChanged ? "the server came back on a new track version" : "the server was reset";
    rows.push(
      <TodoRow key={`reset-${r.id}`} icon={RotateCcw} action="Answer"
        title={`${r.seriesName ? `${r.seriesName}: ` : ""}keep the practice times from ${where}?`}
        detail={`${r.drivers} driver${r.drivers === 1 ? "" : "s"} with a time · ${why} · ${ago(r.endedAt)}. They are off the board until answered.`}
        onAction={() => onReset(r.series)} />
    );
  }
  for (const q of requests.slice(0, 3)) {
    rows.push(
      <TodoRow key={`req-${q.discordId}`} icon={Hand} action="Link driver"
        title={`${q.name} wants to race`}
        detail={`${q.text ? `Asked for ${q.text}` : "Asked for a seat"} · ${ago(q.at)}. Linking them to a driver answers it.`}
        onAction={() => onPick("members")} />
    );
  }
  if (requests.length > 3) {
    rows.push(<TodoRow key="req-more" icon={Hand} action="Open" title={`${requests.length - 3} more asked to race`} onAction={() => onPick("members")} />);
  }
  // Newcomers who signed themselves up and that the site found something
  // about (backend lib/newcomers.js reviewNewcomers): who they may already be,
  // or a brand-new Discord account. The clean ones never reach this card.
  // Already racing as reserves, so this is a check rather than a wait: doing
  // nothing keeps them, and the Members tab has the buttons.
  const whyListed = (n) => {
    const bits = [];
    if (n.maybe) {
      bits.push(
        n.maybe.claimed
          ? `${n.maybe.why.includes("steam") ? "Their Steam account" : "Their name"} points at ${n.maybe.name}, who already has a login. Maybe a second account.`
          : `Might be ${n.maybe.name} (${n.maybe.why.includes("steam") ? "same Steam account" : n.maybe.why.includes("handle") ? "same Discord name" : n.maybe.why.includes("name") ? "same name" : "similar name"}).`
      );
    }
    // Their age on the day they signed up, which is what was checked.
    if (n.newAccountDays != null)
      bits.push(
        n.newAccountDays === 0
          ? "Their Discord account was made the day they signed up."
          : `Their Discord account was ${n.newAccountDays === 1 ? "1 day" : `${n.newAccountDays} days`} old when they signed up.`
      );
    return bits.join(" ");
  };
  for (const n of newDrivers.slice(0, 3)) {
    rows.push(
      <TodoRow key={`new-${n.discordId}`} icon={UserRoundPlus} action="Check"
        title={`${n.name} signed up as a new driver`}
        detail={`${whyListed(n)} ${n.at ? `Signed up ${ago(n.at)}.` : ""}`.trim()}
        onAction={() => onPick("members")} />
    );
  }
  if (newDrivers.length > 3) {
    const k = newDrivers.length - 3;
    rows.push(<TodoRow key="new-more" icon={UserRoundPlus} action="Open" title={`${k} more new driver${k === 1 ? "" : "s"} to check`} onAction={() => onPick("members")} />);
  }
  for (const g of givenBack) {
    rows.push(<TodoRow key={`back-${g.offerId}`} icon={UserMinus} action="Open" title={g.title} detail={`${g.body || ""} ${ago(g.at)}.`.trim()} onAction={() => navigate(g.link || "/attendance")} />);
  }
  if (count("market")) {
    const n = count("market");
    rows.push(<TodoRow key="market" icon={Armchair} action="Open" title={`${n} seat${n === 1 ? "" : "s"} waiting on a decision`} detail="Reserves have put their hand up. Pick who gets the seat." onAction={() => onPick("market")} />);
  }
  if (quietLogins) {
    rows.push(<TodoRow key="logins" icon={UserRoundX} action="Open" title={`${quietLogins} login${quietLogins === 1 ? "" : "s"} without a driver`} detail="Signed in with Discord, but no driver yet. Someone new gets one on their first race answer. A returning driver needs linking to their old entry." onAction={() => onPick("members")} />);
  }
  if (count("feedback")) {
    const n = count("feedback");
    rows.push(<TodoRow key="feedback" icon={Bug} action="Open" title={`${n} bug report${n === 1 ? "" : "s"} waiting`} detail="New, or the sender has replied since." onAction={() => onPick("feedback")} />);
  }
  if (!rows.length) return null;
  return (
    <section className="card mb-4 overflow-hidden" aria-label="To do">
      <div className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-2.5">
        <h2 className="font-mono text-[11px] font-bold uppercase tracking-wider text-eyebrow">To do</h2>
        <span className="font-mono text-[11px] tabular-nums text-light">{rows.length} open</span>
      </div>
      <ul className="divide-y divide-border">{rows}</ul>
    </section>
  );
}

// --- TRAINING BEST LAPS -----------------------------------------------------
// Between two race weekends the server sits in an open practice session for
// days, and the race server keeps only the session it is in: every restart of
// it wipes the week's times off the Live page. The server manager still has
// them — a result file per session, sectors and all — and this is where an
// admin hands those files to the site so the board carries their laps.
// The question a server reset asks (lib/liveResetKeep.js on the server side).
//
// The race server is restarted when a new version of a track goes up, and a
// time set before a track-limits fix can be a time nobody can reach after it.
// So the relay parks the ended session's times instead of putting them back on
// the board, and this is where somebody says keep or drop. The button that is
// already the loud one follows what actually happened: the track changing is
// the reason to drop, and a plain restart is the reason to keep.
function ResetPrompt({ pending, onAnswered }) {
  const changed = pending.trackChanged;
  const [alsoClear, setAlsoClear] = useState(changed && pending.carried > 0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  async function answer(keep) {
    setBusy(true);
    setErr(null);
    try {
      await api.answerTrainingReset(pending.id, { keep, clearCarried: alsoClear && !keep });
      // The To do card lists this question too; it goes with the answer.
      window.dispatchEvent(new Event(TODO_CHANGED_EVENT));
      onAnswered();
    } catch (e) {
      setErr(e.message);
      setBusy(false);
    }
  }

  const when = pending.endedAt ? new Date(pending.endedAt) : null;
  const where = (side) => (side.layout ? `${side.track} · ${side.layout}` : side.track || "—");
  // Race night rather than a reset: the server cycles practice -> qualifying ->
  // race on the same track, which takes the week's times off the board just the
  // same. Nothing about them is in doubt, so the question only says where they
  // went.
  const SESSION = { 1: "practice", 2: "qualifying", 3: "the race" };
  const movedOn = !changed && pending.after.sessionType > 1 ? SESSION[pending.after.sessionType] : null;

  return (
    <div className={`rounded-xl border p-4 ${changed ? "border-amber-500/40 bg-amber-500/5" : "border-border bg-surface2/60"}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="font-display text-base font-extrabold uppercase tracking-tight text-dark">
          {movedOn ? "Practice session ended" : "Server reset detected"}
        </h3>
        {when && (
          <span className="font-mono text-xs text-light">
            {when.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
          </span>
        )}
      </div>
      <p className="mt-2 text-sm text-light">
        The session held <b className="text-dark">{pending.drivers}</b> driver
        {pending.drivers === 1 ? "" : "s"} with a time on{" "}
        <b className="text-dark">{where(pending.before)}</b>
        {!movedOn && pending.after.track && (
          <>
            , and the server came back on <b className="text-dark">{where(pending.after)}</b>
          </>
        )}
        . They are not on the board until you say so.
      </p>
      {changed ? (
        <p className="mt-2 text-sm text-warn">
          The track is a different version than the one those times were set on. If this was a track-limits fix,
          they may be times nobody can reach now.
        </p>
      ) : movedOn ? (
        <p className="mt-2 text-sm text-light">
          The server moved on to {movedOn} on the same track, so this is a race weekend rather than a reset.
          Keeping them puts the week back on the board when it is in practice again.
        </p>
      ) : (
        <p className="mt-2 text-sm text-light">
          Same track, same layout, so this looks like a plain restart.
        </p>
      )}
      {changed && pending.carried > 0 && (
        <label className="mt-3 flex cursor-pointer items-start gap-2 text-sm text-medium">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-primary"
            checked={alsoClear}
            onChange={(e) => setAlsoClear(e.target.checked)}
            disabled={busy}
          />
          <span>
            Also take the <b className="text-dark">{pending.carried}</b> time
            {pending.carried === 1 ? "" : "s"} already carried for this circuit off the board. They were set on the
            old version too, and the board shows every layout of a circuit as one.
          </span>
        </label>
      )}
      {err && (
        <div className="mt-3">
          <Notice kind="error">{err}</Notice>
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          className={changed ? "btn-primary" : "btn-secondary"}
          onClick={() => answer(false)}
          disabled={busy}
        >
          {busy ? "Working…" : "Drop the times"}
        </button>
        <button
          className={changed ? "btn-secondary" : "btn-primary"}
          onClick={() => answer(true)}
          disabled={busy}
        >
          {busy ? "Working…" : changed ? "Keep them anyway" : "Keep the times"}
        </button>
      </div>
    </div>
  );
}

function TrainingBestLapsAdmin() {
  const { current: series } = useSeries();
  const ask = useAsk();
  // "" means "whatever the race server is on right now"; a named track is one
  // the server has left, looked at again.
  const [track, setTrack] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploaded, setUploaded] = useState(null);
  const [err, setErr] = useState(null);
  const fileInput = useRef(null);

  const { data, loading, error, reload } = useApi(useCallback(() => api.trainingBestLaps(track || null), [track]));

  // Arriving from the notification (?focus=training). This card is at the
  // bottom of a very long tab, so being sent to the right tab of the right
  // series still meant scrolling past everything else to find the question the
  // alert was about. Once, on the first render that has the answer in.
  const cardRef = useRef(null);
  const focused = useRef(false);
  useEffect(() => {
    if (focused.current || !data) return;
    if (new URLSearchParams(window.location.search).get("focus") !== "training") return;
    focused.current = true;
    // Asked for once: left in the address, a switch of the series (which
    // remounts this card) would scroll it into view again.
    const params = new URLSearchParams(window.location.search);
    params.delete("focus");
    replaceQuery(params);
    // Straight there, not a glide: the card sits twenty screens down, and a
    // smooth scroll over that distance is a blur that takes seconds. A link
    // that says "answer it here" should land on it.
    cardRef.current?.scrollIntoView({ block: "center" });
  }, [data]);

  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (loading || !data) return <div className="card p-5 text-sm text-light">Loading…</div>;

  const rows = data.rows || [];
  const practice = data.session?.type === "Practice";

  // The session files from the server manager. Each one lands on the track it
  // names, whatever the dropdown says — the file knows better than the form.
  async function uploadFiles(files) {
    if (!files?.length) return;
    setBusy(true);
    setErr(null);
    setUploaded(null);
    try {
      const res = await api.uploadTrainingLaps(series?.slug || data.series, files);
      setUploaded(res.results || []);
      reload();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  // One lap off the board. What makes this more than deleting a row: the lap
  // is blocked as well, so the session file it came in will not put it back
  // and neither will the race server, which is very likely still sitting in
  // the session it was set in and still calling it that driver's best.
  async function removeRow(row) {
    const ok = await ask({
      title: "Remove this lap?",
      body: `${row.name} · ${formatLapTime(row.lapTimeMs)} comes off the Live page. It stays off until they set a different time: uploading the session file again will not bring it back, and neither will the race server while it is still holding this lap. You can put it back here.`,
      danger: true,
      confirmLabel: "Remove lap",
    });
    if (!ok) return;
    setBusy(true);
    setErr(null);
    setUploaded(null);
    try {
      await api.removeTrainingLap(row.trackKey || data.trackKey, row.driverKey, row.lapTimeMs);
      reload();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function putBack(block) {
    setBusy(true);
    setErr(null);
    try {
      await api.restoreTrainingLap(block.trackKey || data.trackKey, block.id);
      reload();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(key) {
    // Every driver's time on the circuit, gone for good: unlike a single lap
    // there is no "put back" for this one.
    const ok = await ask({
      title: "Remove every training time on this track?",
      body: "All drivers' best laps for this circuit come off the Live page and cannot be put back here.",
      danger: true,
      confirmLabel: "Remove all",
    });
    if (!ok) return;
    setBusy(true);
    setErr(null);
    setUploaded(null);
    try {
      await api.clearTrainingBestLaps(key);
      if (track === key) setTrack("");
      reload();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={cardRef} className="card space-y-5 p-5">
      <CardHead eyebrow="Live Timing" title="Training best times" />
      <p className="text-sm text-light">
        Keeps the week&rsquo;s practice times on the Live page when the race server restarts. After a reset the
        site asks here whether to keep them; for anything it missed, drop the server manager&rsquo;s practice
        result JSONs below.
      </p>
      <HelpNote label="How it works">
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <b className="text-dark">Uploads:</b> one or several JSONs from the server manager&rsquo;s Results page.
            Each lands on the track it names; the fastest clean lap per driver is kept, and a second file only adds
            drivers or improves times.
          </li>
          <li>
            <b className="text-dark">Resets:</b> the site asks instead of putting the times straight back, because a
            restart usually means a new track version, and a time from before a track-limits fix may be out of
            reach after it.
          </li>
          <li>
            <b className="text-dark">On the board:</b> the faster lap wins per driver, live or carried. Practice
            only; qualifying and races show just their own session.
          </li>
          <li>
            <b className="text-dark">Layouts:</b> one circuit is one board, whatever the layout was called that day
            (nabs_baku_2025 and nabs_baku are both Baku).
          </li>
          <li>
            <b className="text-dark">Per season:</b> everything here belongs to season {data.season}. A new season
            starts from an empty board.
          </li>
          <li>
            <b className="text-dark">Remove</b> takes one lap off for good, also while the server still holds it.
            The driver is back once they set a different time, and removed laps can be put back at the bottom of
            this card.
          </li>
        </ul>
      </HelpNote>

      {err && <Notice kind="error">{err}</Notice>}

      {/* A reset the relay caught, waiting on an answer. Above the upload,
          because it is the one thing on this card that is asking rather than
          offering. */}
      {(data.pending || []).map((p) => (
        <ResetPrompt key={p.id} pending={p} onAnswered={reload} />
      ))}

      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          multiple
          className="text-sm text-medium"
          disabled={busy}
          onChange={(e) => uploadFiles([...(e.target.files || [])])}
        />
        {busy && <span className="text-sm text-light">Reading…</span>}
      </div>
      {uploaded && (
        <ul className="space-y-1 text-sm">
          {uploaded.map((r, i) => (
            <li key={`${r.name}-${i}`} className={r.ok ? "text-dark" : "text-warn"}>
              <span className="font-mono text-xs">{r.name}</span>
              {r.ok ? (
                <>
                  {" — "}
                  {r.type} on <b>{r.trackKey}</b>: {r.drivers} driver{r.drivers === 1 ? "" : "s"}, {r.withSectors}{" "}
                  with sectors, {r.improved} new or improved, {r.onBoard} on the board now
                  {r.blocked ? `, ${r.blocked} skipped (removed earlier)` : ""}
                </>
              ) : (
                <> — {r.error}</>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold uppercase tracking-widest text-light">
          Track
          <select
            className="input mt-1 max-w-xs"
            value={track}
            onChange={(e) => setTrack(e.target.value)}
            disabled={busy}
          >
            <option value="">
              {data.session?.trackName
                ? `On the server now — ${data.session.trackName}`
                : "On the server now (server is off air)"}
            </option>
            {(data.tracks || []).map((t) => (
              <option key={t.trackKey} value={t.trackKey}>
                {t.track || t.trackKey}
                {t.layout ? ` · ${t.layout}` : ""} ({t.laps} driver{t.laps === 1 ? "" : "s"})
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="text-sm text-light">
        Board: <b className="text-dark">{data.serverKey}</b>
        {" · "}
        Track: <b className="text-dark">{data.trackKey || "—"}</b>
        {" · "}
        Session: <b className="text-dark">{data.session?.type || (data.connected ? "—" : "off air")}</b>
        {!!(data.files || []).length && (
          <>
            {" · "}
            {data.files.length} file{data.files.length === 1 ? "" : "s"}:{" "}
            <span className="font-mono text-xs">{data.files.map((f) => f.name).join(", ")}</span>
          </>
        )}
        {(data.carriedKeys || []).length > 1 && (
          <>
            {" · "}
            Layouts carried as one circuit:{" "}
            <span className="font-mono text-xs">{data.carriedKeys.join(", ")}</span>
          </>
        )}
      </div>

      {!practice && data.trackKey && !!rows.length && (
        <Notice kind="info">
          This server is not in a practice session right now, so the carried laps are not visible until it is back
          in one. They are kept either way.
        </Notice>
      )}

      {/* The board matches carried laps on the CIRCUIT the race server reports
          (the key before "--"), so a layout renamed between two weeks is not
          a mismatch. A different circuit is: those laps sit on the board of
          the track the file names, and only appear when the server is on it. */}
      {data.session?.trackKey &&
        data.trackKey &&
        data.baseTrack &&
        !data.session.trackKey.startsWith(`${data.baseTrack}--`) &&
        data.session.trackKey !== data.baseTrack && (
          <Notice kind="info">
            You are looking at <b className="text-dark">{data.trackKey}</b>, and the server&rsquo;s board is on{" "}
            <b className="text-dark">{data.session.trackKey}</b> — a different circuit. These laps appear when the
            server is back on {data.baseTrack}.
          </Notice>
        )}

      {!rows.length ? (
        <Notice kind="info">Nothing carried for this track yet — no session file has been given for it.</Notice>
      ) : (
        <div className="scrollbar-slim overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left font-mono text-[11px] font-bold uppercase tracking-widest text-light">
                <th className="py-2 pr-3">Driver</th>
                <th className="py-2 pr-3">Best time</th>
                <th className="py-2 pr-3">Where from</th>
                <th className="py-2 pr-3">Layout</th>
                <th className="py-2 pr-3">Sectors</th>
                <th className="py-2 pr-3">On the board</th>
                <th className="py-2"></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.driverKey}-${r.lapTimeMs}-${i}`} className="border-b border-border/60">
                  <td className="py-2 pr-3 font-semibold text-dark">
                    {r.name}
                    {r.team && <span className="ml-2 text-xs font-normal text-light">{r.team}</span>}
                  </td>
                  <td className="py-2 pr-3 font-mono tabular-nums text-dark">{formatLapTime(r.lapTimeMs)}</td>
                  <td className="py-2 pr-3 text-xs text-light">
                    {r.source === "live" ? "Session on the server" : "Carried"}
                  </td>
                  <td className="py-2 pr-3 font-mono text-xs text-light">
                    {r.trackKey?.includes("--") ? r.trackKey.slice(r.trackKey.indexOf("--") + 2) : "—"}
                  </td>
                  <td className="py-2 pr-3 text-xs text-light">{r.sectors ? "Yes" : "—"}</td>
                  <td className={`py-2 pr-3 text-xs font-semibold ${r.shown ? "text-success" : "text-medium"}`}>
                    {r.shown
                      ? "Shown"
                      : r.source === "live"
                        ? "A carried lap is faster"
                        : `Live lap is faster (${formatLapTime(r.liveMs)})`}
                  </td>
                  <td className="py-2 text-right">
                    <button className="btn-secondary text-xs" onClick={() => removeRow(r)} disabled={busy}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!!(data.removed || []).length && (
        <div className="space-y-2 border-t border-border pt-4">
          <div className="text-xs font-semibold uppercase tracking-widest text-light">
            Taken off this circuit
          </div>
          <p className="text-sm text-light">
            These laps are off the board and cannot come back on their own. A new time by the same driver is saved
            as usual.
          </p>
          {data.removed.map((b) => (
            <div key={b.id} className="flex flex-wrap items-center gap-3 text-sm">
              <span className="font-semibold text-dark">{b.name || "Unknown driver"}</span>
              <span className="font-mono tabular-nums text-medium">{formatLapTime(b.lapTimeMs)}</span>
              <span className="text-light">
                {b.removedAt ? new Date(b.removedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : ""}
                {b.restorable ? "" : " · was the race server's own lap, so putting it back only allows it again"}
              </span>
              <button className="btn-secondary text-xs" onClick={() => putBack(b)} disabled={busy}>
                Put back
              </button>
            </div>
          ))}
        </div>
      )}

      {!!(data.tracks || []).length && (
        <div className="space-y-2 border-t border-border pt-4">
          <div className="text-xs font-semibold uppercase tracking-widest text-light">
            Tracks carried in season {data.season}
          </div>
          {data.tracks.map((t) => (
            <div key={t.trackKey} className="flex flex-wrap items-center gap-3 text-sm">
              <span className="font-semibold text-dark">{t.trackKey}</span>
              <span className="text-light">
                {t.laps} driver{t.laps === 1 ? "" : "s"}
                {t.bestMs ? ` · best ${formatLapTime(t.bestMs)}` : ""}
                {t.files ? ` · ${t.files} file${t.files === 1 ? "" : "s"}` : ""}
                {t.changedAt ? ` · ${new Date(t.changedAt).toLocaleDateString()}` : ""}
              </span>
              <button className="btn-secondary text-xs" onClick={() => remove(t.trackKey)} disabled={busy}>
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// --- LOGIN -----------------------------------------------------------------
function Login({ onSuccess, expired }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { token } = await api.login(pin);
      setToken(token);
      onSuccess();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-sm">
      <PageHeader eyebrow="League Office" title="Admin Login" />
      <form onSubmit={submit} className="card space-y-4 p-6">
        {expired && <Notice kind="info">Your session expired. Please log in again.</Notice>}
        <Field label="Admin PIN" tone="plain">
          <input
            type="password"
            className="input"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="••••••••"
            autoFocus
          />
        </Field>
        {error && <Notice kind="error">{error}</Notice>}
        <button className="btn-primary w-full" disabled={busy}>
          {busy ? "Checking…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}

// --- EDIT RESULTS ----------------------------------------------------------
const STATUSES = ["FINISHED", "DNS", "DNF", "DSQ"];

// Date -> value for a <input type="datetime-local"> in the admin's local time.
function toLocalInput(date) {
  if (!date) return "";
  const d = new Date(date);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// <input type="datetime-local"> value -> unambiguous ISO instant for the API.
// The raw "2026-08-15T19:00" string carries NO timezone; the deployed backend
// runs on UTC and would read it as 19:00 UTC (21:00 German time) — the admin
// would save a time and get a different one back. The browser parses the
// string in the admin's own zone, which is exactly what they meant.
function fromLocalInput(value) {
  if (!value) return null;
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

// Lap-time input for the honours card: "1:23.456" (or plain seconds "83.456")
// -> milliseconds. null = empty or unreadable.
function lapInputToMs(text) {
  const t = String(text || "").trim().replace(",", ".");
  if (!t) return null;
  const m = t.match(/^(?:(\d+):)?(\d+(?:\.\d{1,3})?)$/);
  if (!m) return null;
  const ms = Math.round((Number(m[1] || 0) * 60 + Number(m[2])) * 1000);
  return ms > 0 ? ms : null;
}
function msToLapInput(ms) {
  if (!ms || ms <= 0 || ms > 1_800_000) return "";
  const min = Math.floor(ms / 60000);
  const sec = ((ms % 60000) / 1000).toFixed(3).padStart(6, "0");
  return `${min}:${sec}`;
}

// Race-time input for the results editor. The winner gets their FULL race time
// ("45:12.345" or "1:02:03.456"); everyone else either a full time too or a
// gap behind the winner ("+12.345", "+1:05.231"). Returns the reading, not yet
// anchored: {kind: "empty"|"bad"|"abs"|"gap", ms}.
function parseRaceTimeInput(text) {
  const t = String(text || "").trim().replace(",", ".");
  if (!t) return { kind: "empty", ms: null };
  const gap = t.startsWith("+");
  const body = gap ? t.slice(1).trim() : t;
  if (!/^\d+(:\d{1,2}){0,2}(\.\d{1,3})?$/.test(body)) return { kind: "bad", ms: null };
  let s = 0;
  for (const p of body.split(":")) s = s * 60 + Number(p);
  const ms = Math.round(s * 1000);
  if (!(ms > 0)) return { kind: "bad", ms: null };
  return { kind: gap ? "gap" : "abs", ms };
}

// What the results editor holds, one comparable string per part it saves on
// its own (the classification, the race details, Driver of the Day, the
// honours). The baseline is taken when a round is opened and moved on by each
// successful save, and a part whose string differs is unsaved.
//
// The classification is compared on what the save sends, not on the row
// objects: those also carry the baselines the overwrite guard asks from, and
// a row added and removed again is no change at all.
const EMPTY_META = { track: "", date: "", qualiMinutes: "", qualiT2Minutes: "", qualiT1Minutes: "", raceFormat: "SINGLE", sprintLaps: "", raceLaps: "", pointsTable: "", carClasses: "", info: "" };
const EMPTY_HONOURS = { pole: "", poleTime: "", fl: "", flTime: "" };
// What the Classes field holds ("GTP, GT3"), as the list the server stores:
// null for one field (backend lib/raceClasses.js says why a list is refused).
function classesOf(text) {
  const list = String(text || "").split(",").map((c) => c.replace(/\s+/g, " ").trim()).filter(Boolean);
  return list.length >= 2 ? list : null;
}
function resultsSnap(rs) {
  return JSON.stringify(
    rs.map((r) => [
      r.driverId,
      String(r.position).trim(),
      r.status,
      r.subForTeamId || "",
      Number(r.penaltySeconds) || 0,
      String(r.grid).trim(),
      String(r.time).trim(),
      String(r.contacts).trim(),
      String(r.lapsLed).trim(),
      !!r.isNew,
      r.carClass || "",
    ])
  );
}
const detailsSnap = (m) => JSON.stringify(m);
const dotdSnap = (id, by) => JSON.stringify([id || "", id ? by.trim() : ""]);
const honoursSnap = (h) => JSON.stringify(h);
const EMPTY_BASELINE = {
  results: resultsSnap([]),
  details: detailsSnap(EMPTY_META),
  dotd: dotdSnap("", ""),
  honours: honoursSnap([EMPTY_HONOURS, {}]),
};

function EditResults() {
  const ask = useAsk();
  // A season running Division 2 has a second race per round (the second
  // server's), edited here like a sprint is.
  const { current: editSeason } = useSeason();
  // Sprints included: a sprint classification is edited (penalties, driver
  // swaps, deletion) exactly like any stored result, and this picker is the
  // one place in the admin that has to reach it.
  const { data: races, reload: reloadRaces } = useApi(useCallback(() => api.races(undefined, { includeSprints: true }), []));
  const { data: teams } = useApi(useCallback(() => api.teams(), []));

  // How the picker and the delete dialogs name a row. A sprint row is named
  // for the round it scores under; the event of a sprint weekend says
  // "feature" so the two halves read apart.
  function raceLabel(race) {
    if (!race) return "this race";
    const kind = race.type || (race.isSpecialEvent ? "SPECIAL" : "CHAMPIONSHIP");
    const parent = race.sprintOf || race.division2Of
      ? (races || []).find((p) => p.id === (race.sprintOf || race.division2Of))
      : null;
    const what = race.division2Of
      ? parent?.number != null ? `Round ${parent.number} Division 2` : "Division 2"
      : race.sprintOf
      ? parent?.number != null ? `Round ${parent.number} sprint` : "Sprint"
      : kind === "TRAINING" ? "Training"
      : kind === "SPECIAL" ? "Event"
      : race.raceFormat === "SPRINT_FEATURE" ? `Round ${race.number} feature`
      : `Round ${race.number}`;
    return `${what} · ${race.track}`;
  }

  // The picker, in calendar order: each round, then the sprint hanging off it
  // — the stored one, or the entry that creates it on first save.
  const pickerEntries = [];
  {
    const all = races || [];
    const childOf = new Map(all.filter((r) => r.sprintOf).map((r) => [r.sprintOf, r]));
    const div2Of = new Map(all.filter((r) => r.division2Of).map((r) => [r.division2Of, r]));
    for (const r of all) {
      if (r.sprintOf || r.division2Of) continue;
      const kind = r.type || (r.isSpecialEvent ? "SPECIAL" : "CHAMPIONSHIP");
      // Championship rounds always; trainings/events join once they have
      // stored results (that's what there is to edit or delete). A special
      // event that has been run joins without, so an old one with nothing but
      // a results post in Discord can be typed in by hand.
      const runEvent = kind === "SPECIAL" && (!r.date || new Date(r.date).getTime() < Date.now());
      if (kind !== "CHAMPIONSHIP" && !(r.resultCount > 0) && !runEvent) continue;
      pickerEntries.push({ value: r.id, label: raceLabel(r) });
      const child = childOf.get(r.id);
      if (child) pickerEntries.push({ value: child.id, label: raceLabel(child) });
      else if (r.raceFormat === "SPRINT_FEATURE" && r.number != null)
        pickerEntries.push({ value: `sprint:${r.id}`, label: `Round ${r.number} sprint · ${r.track} (nothing stored yet)` });
      const div2 = div2Of.get(r.id);
      if (div2) pickerEntries.push({ value: div2.id, label: raceLabel(div2) });
      else if (editSeason?.division2 && kind === "CHAMPIONSHIP" && r.number != null)
        pickerEntries.push({ value: `div2:${r.id}`, label: `Round ${r.number} Division 2 · ${r.track} (nothing stored yet)` });
    }
  }

  // What the picker holds: a race id, or "sprint:<eventId>" for the SPRINT of
  // a sprint+feature weekend that has nothing on file yet. Such a sprint has
  // no row of its own until its first save (lib/sprintRaces.js creates the
  // hidden child then), so the editor addresses it through its event and the
  // session flag, exactly as the import does.
  //
  // It opens on the round the other race-weekend tabs were last on, or else
  // on the latest round that has been run (hooks/useSharedRound.js). A sprint
  // is shared as its event, the only one of the two the other tabs know.
  const [pick, pickRound, setPick] = useSharedRound(
    races ? pickerEntries.map((e) => e.value) : null,
    latestPastRace((races || []).filter((r) => !r.sprintOf && !r.division2Of), { completedOnly: true })?.id
  );
  const sharedIdOf = (value) => {
    if (value.startsWith("sprint:")) return value.slice("sprint:".length);
    if (value.startsWith("div2:")) return value.slice("div2:".length);
    const row = (races || []).find((r) => r.id === value);
    return row?.sprintOf || row?.division2Of || value;
  };
  const pendingSprint = pick.startsWith("sprint:");
  // "div2:<roundId>": the round's Division 2 race before its first save, the
  // same trick as a pending sprint (backend lib/divisions.js makes the row).
  const pendingDiv2 = pick.startsWith("div2:");
  const raceId = pendingSprint ? pick.slice("sprint:".length) : pendingDiv2 ? pick.slice("div2:".length) : pick;
  const pendingChild = pendingSprint || pendingDiv2;
  // Editing a Division 2 race (stored or about to be): its teams are tier 3.
  const isDiv2 = pendingDiv2 || !!(races || []).find((r) => r.id === pick)?.division2Of;
  const [rows, setRows] = useState([]);
  // race details editor (raceFormat: SINGLE | SPRINT_FEATURE, see lib/raceFormat.js)
  const [meta, setMeta] = useState(EMPTY_META);
  // The race's car classes as stored (["GTP", "GT3"]), null = one field. The
  // results table gets a Class column and the honours card a row per class
  // while this is set; it follows the details card once that is saved.
  const [raceClasses, setRaceClasses] = useState(null);
  const [dotd, setDotd] = useState(""); // Driver of the Day pick
  const [dotdBy, setDotdBy] = useState(""); // who made the pick (streamer)
  // Manually recorded honours (pole / fastest lap, each with an optional lap
  // time of its own) — for archive rounds without imported data. Prefilled
  // with what the round currently shows (recorded or derived), so saving
  // unchanged is a no-op.
  const [honours, setHonours] = useState({ pole: "", poleTime: "", fl: "", flTime: "" });
  // The same per class on a multi-class race: { [class]: { pole, poleTime,
  // fl, flTime } }. Each class has its own pole and fastest lap.
  const [classHonours, setClassHonours] = useState({});
  // The class a driver added from the list below goes into.
  const [addClass, setAddClass] = useState("");
  // The pole sitter named by the round's imported qualifying session, when
  // there is one. Then the pole is not editable here: the site takes it from
  // the session (lib/raceHonours.js), and the grid slot 1 the card used to
  // write is exactly the number a reverse-grid feature race gets wrong.
  const [qualiPole, setQualiPole] = useState(null); // { driverId, name, bestLapMs } | null
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);

  // True while a round's results are on the wire. Blocks the save button, so a
  // press cannot land on rows that belong to a different race.
  const [loadingRace, setLoadingRace] = useState(false);

  // What the stewards decided for this round, per driver, and how much of it
  // has already been written into the classification (see lib/reports.js).
  //
  // Deciding "five seconds" in the Reports tab has never put five seconds on
  // the driver, and still does not: the penalty column below owns the points
  // and nothing is stored until somebody presses save. What the editor no
  // longer needs is anybody's MEMORY — opening a round types the outstanding
  // seconds into the column, exactly as a human would, and the seconds are
  // marked as entered only once the save has actually gone through.
  const [penalties, setPenalties] = useState(null);
  // Which rows the editor filled in when the round was opened, for the line
  // that says so. A number typed into a table by something other than the
  // person looking at it has to announce itself.
  const [prefilled, setPrefilled] = useState([]);
  // Keys for rows added by hand. A stored row is keyed by the driver who held
  // it when the round was opened; a hand-added row has no such history, and
  // its driver can still be swapped, so it gets a key of its own.
  const nextRowKey = useRef(1);
  // A message to show once the picker has moved to another row: the first
  // save of a sprint creates its row and the editor moves over to it, and
  // the reset below would otherwise wipe the "saved" line on the way.
  const msgAfterSwitch = useRef(null);
  // What was last loaded or saved, per part (see resultsSnap above).
  const [baseline, setBaseline] = useState(EMPTY_BASELINE);

  useEffect(() => {
    setError(null);
    setMsg(msgAfterSwitch.current);
    msgAfterSwitch.current = null;
    // Drop the previous round's data the moment the pick changes. Without this
    // the table kept showing the round the admin had just left: press save
    // during the fetch, or after a fetch that FAILED (the catch below sets an
    // error but used to leave the old rows sitting there, save button and all),
    // and one race's classification was written onto another. Everything reset
    // here is per-race and reloaded below.
    setRows([]);
    setMeta(EMPTY_META);
    setRaceClasses(null);
    setDotd("");
    setDotdBy("");
    setHonours(EMPTY_HONOURS);
    setClassHonours({});
    setPenalties(null);
    setPrefilled([]);
    setBaseline(EMPTY_BASELINE);
    if (!pick) return;
    // A sprint with nothing on file has no row to read: the table starts
    // empty and is filled in by hand below.
    if (pick.startsWith("sprint:") || pick.startsWith("div2:")) return;
    const raceId = pick;
    // Two quick changes of the picker race each other; without this guard the
    // slower FIRST response can land last and leave race B selected with race
    // A's rows on screen. Same `alive` pattern the public pages use.
    let alive = true;
    setLoadingRace(true);
    // Read together, because the table is built from both: the classification
    // as it stands, and what the stewards decided that has not reached it yet.
    // A failure to read the reports is not a failure to edit the round — the
    // penalty column then behaves exactly as it did before any of this existed.
    Promise.all([api.raceResults(raceId), api.raceReportPenalties(raceId).catch(() => ({ perDriver: [] }))])
      .then(([d, pen]) => {
        if (!alive) return;
        // Per driver, only where there is something still to write. Two
        // incidents in one race add up here, because the table has one penalty
        // cell per driver — compared one report at a time, typing five would
        // have satisfied both and the second penalty would quietly vanish.
        const owed = new Map(
          (pen?.perDriver || []).filter((g) => g.driverId && g.outstanding).map((g) => [g.driverId, g])
        );
        setPenalties(pen || { perDriver: [] });
        const filledIn = [];
        const metaNow = {
          track: d.race?.track || "",
          date: toLocalInput(d.race?.date),
          qualiMinutes: d.race?.qualiMinutes ?? "",
          qualiT2Minutes: d.race?.qualiT2Minutes ?? "",
          qualiT1Minutes: d.race?.qualiT1Minutes ?? "",
          raceFormat: d.race?.raceFormat || "SINGLE",
          sprintLaps: d.race?.sprintLaps ?? "",
          raceLaps: d.race?.raceLaps ?? "",
          pointsTable: Array.isArray(d.race?.pointsTable) ? d.race.pointsTable.join(", ") : "",
          carClasses: Array.isArray(d.race?.carClasses) ? d.race.carClasses.join(", ") : "",
          info: d.race?.info || "",
        };
        setMeta(metaNow);
        const classesNow = Array.isArray(d.race?.carClasses) && d.race.carClasses.length >= 2 ? d.race.carClasses : null;
        setRaceClasses(classesNow);
        const dotdNow = d.race?.driverOfTheDay?.driverId || "";
        const dotdByNow = d.race?.driverOfTheDay?.pickedBy || "";
        setDotd(dotdNow);
        setDotdBy(dotdByNow);
        let honoursNow;
        {
          // Current honours: pole = the imported qualifying session's fastest
          // driver where one is on file (read-only here), else the grid-1 row
          // (its quali lap is the pole time); fastest lap = the recorded holder
          // if there is one, else the best stored lap of the field.
          const laps = d.results.filter((r) => r.bestLapMs > 0 && r.bestLapMs <= 1_800_000);
          const derivedFl = laps.length
            ? laps.reduce((b, r) => (r.bestLapMs < b.bestLapMs ? r : b)).driverId
            : "";
          const fl = d.race?.fastestLapDriverId || derivedFl;
          const flRow = d.results.find((r) => r.driverId === fl);
          const qPole = Array.isArray(d.quali)
            ? d.quali.find((q) => q.position === 1 && q.bestLapMs > 0 && q.bestLapMs <= 1_800_000) || null
            : null;
          setQualiPole(qPole ? { driverId: qPole.driverId || null, name: qPole.name, bestLapMs: qPole.bestLapMs } : null);
          const poleRow = d.results.find((r) => r.grid === 1);
          honoursNow = {
            pole: qPole ? qPole.driverId || "" : poleRow?.driverId || "",
            poleTime: msToLapInput(qPole ? qPole.bestLapMs : poleRow?.qualiTimeMs),
            fl,
            flTime: msToLapInput(flRow?.bestLapMs),
          };
          setHonours(honoursNow);
        }
        // Per class on a multi-class race: the recorded holder in the class,
        // else the class's best stored lap; the pole is the class's grid 1.
        const classHonoursNow = {};
        for (const cls of classesNow || []) {
          const inClass = d.results.filter((r) => r.carClass === cls);
          const laps = inClass.filter((r) => r.bestLapMs > 0 && r.bestLapMs <= 1_800_000);
          const recorded = (d.race?.fastestLapDriverIds || []).find((id) => inClass.some((r) => r.driverId === id));
          const fl = recorded || (laps.length ? laps.reduce((b, r) => (r.bestLapMs < b.bestLapMs ? r : b)).driverId : "");
          const flRow = inClass.find((r) => r.driverId === fl);
          const poleRow = inClass.find((r) => r.grid === 1);
          classHonoursNow[cls] = {
            pole: poleRow?.driverId || "",
            poleTime: msToLapInput(poleRow?.qualiTimeMs),
            fl,
            flTime: msToLapInput(flRow?.bestLapMs),
          };
        }
        setClassHonours(classHonoursNow);
        // Stored race times prefill the Time / Gap inputs: the winner (and any
        // car with a smaller total, e.g. lapped ones) as a full time, the rest
        // as "+gap" behind the winner, exactly the way they'd be typed in.
        const p1Row = d.results.find(
          (x) => (x.rawPosition ?? x.position) === 1 && x.status === "FINISHED" && x.totalTimeMs > 0
        );
        const anchorMs = p1Row?.totalTimeMs ?? null;
        const rowsNow = d.results.map((r) => {
            const raw = r.rawPosition ?? r.position ?? "";
            // What this driver's reports still owe the classification. Noted as
            // well as added, so the table can say out loud which cells it typed
            // in by itself.
            const owes = owed.get(r.driverId);
            if (owes) filledIn.push({ driverId: r.driverId, name: r.name, seconds: owes.outstanding });
            return {
              rowKey: r.driverId,
              isNew: false, // stored in the round (a hand-added row is not, until saved)
              driverId: r.driverId,
              // Who held this row when it was loaded — a driver swap sends this
              // as prevDriverId so the row's race data (time, grid, telemetry)
              // follows the correction instead of being wiped.
              origDriverId: r.driverId,
              name: r.name,
              position: raw, // raw finishing position (penalty is separate)
              status: r.status,
              // The car class on a multi-class race ("" = none picked yet).
              carClass: r.carClass || "",
              origClass: r.carClass || "",
              subForTeamId: r.subForTeam?.id || "",
              ownTeamName: r.team?.name || "", // so the sub dropdown can say which team "own team" is
              // The stored penalty PLUS whatever the stewards decided and the
              // classification has not heard about yet. Never below zero: a
              // penalty taken back after it was entered subtracts, and a round
              // whose cell was cleared by hand in the meantime must not go
              // negative because of it.
              penaltySeconds: Math.max(0, (r.penaltySeconds || 0) + (owes?.outstanding || 0)),
              grid: r.grid ?? "", // starting position (1 = pole)
              time:
                r.totalTimeMs > 0
                  ? anchorMs && r.driverId !== p1Row.driverId && r.totalTimeMs > anchorMs
                    ? fmtGap(r.totalTimeMs - anchorMs)
                    : fmtDuration(r.totalTimeMs)
                  : "",
              contacts: r.contacts ?? "", // car contacts ("Most incidents")
              lapsLed: r.lapsLed ?? "",
              // The STORED points (null = derived from position). Never round-trip
              // the computed display points — that would freeze them as official.
              points: r.storedPoints ?? null,
              origPos: String(raw),
              origStatus: r.status,
              canSub: r.driverTier === 0,
              // What this row looked like when it was loaded. The save compares
              // against these and asks before overwriting or clearing stored
              // values (a misclick shouldn't silently rewrite a finished
              // round); filling blanks stays question-free.
              origName: r.name,
              origSub: r.subForTeam?.id || "",
              origPenalty: r.penaltySeconds || 0,
              origGrid: String(r.grid ?? ""),
              origTime:
                r.totalTimeMs > 0
                  ? anchorMs && r.driverId !== p1Row.driverId && r.totalTimeMs > anchorMs
                    ? fmtGap(r.totalTimeMs - anchorMs)
                    : fmtDuration(r.totalTimeMs)
                  : "",
              origContacts: String(r.contacts ?? ""),
              origLapsLed: String(r.lapsLed ?? ""),
            };
          });
        setRows(rowsNow);
        setPrefilled(filledIn);
        // The baseline is what is STORED: a penalty the editor typed in from
        // the stewards' decisions is not saved yet, and saying so is the point.
        setBaseline({
          results: resultsSnap(rowsNow.map((r) => ({ ...r, penaltySeconds: r.origPenalty }))),
          details: detailsSnap(metaNow),
          dotd: dotdSnap(dotdNow, dotdByNow),
          honours: honoursSnap([honoursNow, classHonoursNow]),
        });
      })
      .catch((e) => {
        if (alive) setError(e.message);
      })
      .finally(() => {
        if (alive) setLoadingRace(false);
      });
    return () => {
      alive = false;
    };
  }, [pick]);

  function setRow(i, patch) {
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  // Type the decided penalties into the column, for a round where they are not
  // in it. Opening the round does this by itself; the button exists for after
  // somebody has cleared a cell, or for a decision taken while this screen was
  // already open.
  //
  // Brings each driver UP to what their reports decided and never down: a
  // penalty typed here for something no report was filed about (a cut chicane,
  // a jumped start) is the steward's and is left exactly where it is.
  function fillPenalties() {
    const owed = new Map((penalties?.perDriver || []).filter((g) => g.driverId).map((g) => [g.driverId, g]));
    setRows((rs) =>
      rs.map((r) => {
        const g = owed.get(r.driverId);
        if (!g) return r;
        const now = Number(r.penaltySeconds) || 0;
        return now >= g.decided ? r : { ...r, penaltySeconds: g.decided };
      })
    );
  }

  // Season roster (from the teams payload) for the driver-swap dropdown, so a
  // wrongly mapped result can be reassigned to the person who actually drove.
  const roster = (teams || []).flatMap((t) =>
    (t.drivers || []).map((d) => ({ id: d.id, name: d.name, teamId: t.id, teamName: t.name, tier: t.tier }))
  );
  const rosterById = new Map(roster.map((d) => [d.id, d]));
  // Drivers of the season who have no row in the table (yet).
  const usedIds = new Set(rows.map((r) => r.driverId));
  const unlisted = roster.filter((d) => !usedIds.has(d.id));
  // The regular grid: everyone in a Tier 1 or Tier 2 team. Reserves (tier 0)
  // are added one by one, because most of them were not in any given race.
  const unlistedGrid = unlisted.filter((d) => (isDiv2 ? d.tier === 3 : d.tier === 1 || d.tier === 2));
  // Rows the round actually has stored — the Driver of the Day and honours
  // cards only offer those, since both are written against a stored result.
  const savedRows = rows.filter((r) => !r.isNew);

  // Swap the person on a result row. The row keeps its finish, status, penalty
  // and race team: an "own team" drive is pinned to the OLD driver's team via
  // subForTeamId, otherwise the result would silently move to the new driver's
  // own team.
  function swapDriver(i, newId) {
    const nd = rosterById.get(newId);
    if (!nd) return;
    setRows((rs) =>
      rs.map((r, idx) => {
        if (idx !== i) return r;
        const oldOwn = rosterById.get(r.driverId);
        return {
          ...r,
          driverId: newId,
          name: nd.name,
          ownTeamName: nd.teamName,
          subForTeamId: r.subForTeamId || oldOwn?.teamId || "",
        };
      })
    );
  }

  // Rows for drivers who have no stored result in this round. This is how a
  // round is typed in when there is no result JSON to import — the server
  // never wrote one, or it was lost, and all that is left is a message in
  // Discord — and how a driver an import missed is added afterwards. A new
  // row starts blank apart from the driver; the finish position is the one
  // thing the save insists on, because that is what the points come from.
  function newRow(d, position = "", carClass = "") {
    return {
      rowKey: `new-${nextRowKey.current++}`,
      isNew: true,
      driverId: d.id,
      origDriverId: d.id,
      name: d.name,
      position: position === "" ? "" : String(position),
      status: "FINISHED",
      carClass,
      origClass: "",
      subForTeamId: "",
      ownTeamName: d.teamName || "",
      penaltySeconds: 0,
      grid: "",
      time: "",
      contacts: "",
      lapsLed: "",
      points: null,
      origPos: "",
      origStatus: "FINISHED",
      canSub: d.tier === 0,
      origName: d.name,
      origSub: "",
      origPenalty: 0,
      origGrid: "",
      origTime: "",
      origContacts: "",
      origLapsLed: "",
    };
  }

  // One driver, appended at the next free finishing position, so a
  // classification read off a Discord message can be typed in top to bottom:
  // pick the winner, pick second, pick third…
  //
  // On a multi-class race the new row goes into the class picked next to the
  // driver list, numbered after the last car of that class: the results post
  // lists each class top to bottom, and so can the typing.
  function addDriver(id) {
    const d = rosterById.get(id);
    if (!d) return;
    const cls = raceClasses ? addClass || raceClasses[0] : "";
    setRows((rs) => {
      if (rs.some((r) => r.driverId === id)) return rs;
      const taken = rs
        .filter((r) => !raceClasses || r.carClass === cls)
        .map((r) => Number(r.position))
        .filter((n) => Number.isInteger(n) && n > 0);
      return [...rs, newRow(d, taken.length ? Math.max(...taken) + 1 : 1, cls)];
    });
  }

  // The whole regular grid at once, positions left blank to fill in. Whoever
  // was not there is removed again with the × on their row, or set to DNS,
  // which is what an import would have recorded for a car that never started.
  function addGrid() {
    setRows((rs) => {
      const used = new Set(rs.map((r) => r.driverId));
      return [...rs, ...unlistedGrid.filter((d) => !used.has(d.id)).map((d) => newRow(d))];
    });
  }

  // Only a row added by hand can be taken out again here: a stored result
  // leaves the round through "Delete results" below, never by a stray click.
  function removeRow(i) {
    setRows((rs) => rs.filter((r, idx) => idx !== i || !r.isNew));
  }

  // Anchor for "+gap" time entries: the P1 row's full time (fallback: the
  // smallest full time entered anywhere). null while no full time exists yet.
  const timeAnchorOf = (rs) => {
    const absMs = new Map();
    for (const r of rs) {
      const p = parseRaceTimeInput(r.time);
      if (p.kind === "abs") absMs.set(r.driverId, p.ms);
    }
    const p1 = rs.find((r) => String(r.position).trim() === "1" && absMs.has(r.driverId));
    if (p1) return absMs.get(p1.driverId);
    return absMs.size ? Math.min(...absMs.values()) : null;
  };

  // Normalised results for both the live preview and the save. A row keeps its
  // official points only while its finish/status are untouched; once changed,
  // points are derived from position (penalties are handled server-side).
  // Grid, race time, contacts and laps led are sent as entered (empty = none),
  // so archive rounds can be backfilled by hand; unreadable time entries count
  // as none here and block the save with a message instead.
  const toResults = (rs) => {
    const anchor = timeAnchorOf(rs);
    const intOf = (v) => {
      if (v === "" || v == null) return null;
      const n = Number(v);
      return Number.isFinite(n) ? Math.round(n) : null;
    };
    return rs.map((r) => {
      const t = parseRaceTimeInput(r.time);
      return {
        driverId: r.driverId,
        // On a driver swap: tells the server whose stored race data this row
        // inherits (undefined when unchanged — JSON drops it).
        prevDriverId: !r.isNew && r.origDriverId !== r.driverId ? r.origDriverId : undefined,
        position: r.position === "" ? null : Number(r.position),
        status: r.status,
        subForTeamId: r.subForTeamId || null,
        penaltySeconds: Number(r.penaltySeconds) || 0,
        totalTimeMs: t.kind === "abs" ? t.ms : t.kind === "gap" && anchor != null ? anchor + t.ms : null,
        grid: intOf(r.grid),
        contacts: intOf(r.contacts),
        lapsLed: intOf(r.lapsLed),
        // Only on a multi-class race; left off, the server keeps what it has.
        ...(raceClasses ? { carClass: r.carClass || null } : {}),
        points:
          String(r.position) !== r.origPos || r.status !== r.origStatus ? null : r.points ?? null,
      };
    });
  };

  async function save() {
    // Time entries must be readable before anything is written.
    for (const r of rows) {
      if (parseRaceTimeInput(r.time).kind === "bad") {
        setError(
          `Race time for ${r.name} not readable. Winner: full time like 45:12.345, everyone else: full time or a gap like +12.345`
        );
        return;
      }
      for (const [field, value, min] of [
        ["Grid", r.grid, 1],
        ["Contacts", r.contacts, 0],
        ["Laps led", r.lapsLed, 0],
      ]) {
        const t = String(value).trim();
        if (t !== "" && (!/^\d+$/.test(t) || Number(t) < min)) {
          setError(`${field} for ${r.name} must be a whole number of ${min} or more.`);
          return;
        }
      }
    }
    // On a multi-class race every car is in a class: a row without one would
    // be classified on its own, against nobody.
    if (raceClasses) {
      const loose = rows.find((r) => !raceClasses.includes(r.carClass));
      if (loose) {
        setError(`${loose.name} has no class yet. Pick ${raceClasses.join(" or ")} in the Class column.`);
        return;
      }
    }
    if (rows.some((r) => parseRaceTimeInput(r.time).kind === "gap") && timeAnchorOf(rows) == null) {
      setError("Gaps (+…) need the winner's full race time in the P1 row first.");
      return;
    }
    // A hand-added row that is still blank is a driver nobody has classified
    // yet: saved as is, it would score nothing and show as unclassified. The
    // check is for NEW rows only — some archive rounds store points without
    // positions, and those must stay editable.
    for (const r of rows) {
      if (r.isNew && r.status === "FINISHED" && String(r.position).trim() === "") {
        setError(`${r.name} has no finishing position yet. Type it into "Finish", set the status to DNS, DNF or DSQ, or remove the row.`);
        return;
      }
    }
    // Guard against misclicks on a round that already has data: list every
    // edit that overwrites or clears a STORED value and ask once. Filling
    // blanks (the archive backfill workflow) never asks.
    const changed = [];
    for (const r of rows) {
      if (r.isNew) continue; // nothing stored to overwrite
      const mods = [];
      if (r.origDriverId !== r.driverId) mods.push(`driver ${r.origName} → ${r.name}`);
      if (r.origPos !== "" && String(r.position).trim() !== r.origPos)
        mods.push(`finish P${r.origPos} → ${String(r.position).trim() || "none"}`);
      if (r.status !== r.origStatus) mods.push(`status ${r.origStatus} → ${r.status}`);
      if (r.origClass && (r.carClass || "") !== r.origClass) mods.push(`class ${r.origClass} → ${r.carClass || "none"}`);
      if ((r.subForTeamId || "") !== r.origSub && r.origSub) mods.push("race team changed");
      if (r.origPenalty > 0 && Number(r.penaltySeconds) !== r.origPenalty)
        mods.push(`penalty ${r.origPenalty}s → ${Number(r.penaltySeconds) || 0}s`);
      if (r.origGrid !== "" && String(r.grid).trim() !== r.origGrid)
        mods.push(`grid ${r.origGrid} → ${String(r.grid).trim() || "removed"}`);
      if (r.origTime !== "" && r.time.trim() !== r.origTime)
        mods.push(`race time ${r.origTime} → ${r.time.trim() || "removed"}`);
      if (r.origContacts !== "" && String(r.contacts).trim() !== r.origContacts)
        mods.push(`contacts ${r.origContacts} → ${String(r.contacts).trim() || "removed"}`);
      if (r.origLapsLed !== "" && String(r.lapsLed).trim() !== r.origLapsLed)
        mods.push(`laps led ${r.origLapsLed} → ${String(r.lapsLed).trim() || "removed"}`);
      if (mods.length) changed.push(`${r.origName}: ${mods.join(", ")}`);
    }
    if (changed.length) {
      const shown = changed.slice(0, 8).map((c) => `• ${c}`).join("\n");
      const more = changed.length > 8 ? `\n… and ${changed.length - 8} more rows` : "";
      if (
        !(await ask({
          title: "This changes data the round already has stored",
          body: `${shown}${more}\n\nSave anyway? (A backup is written automatically first.)`,
          danger: true,
          confirmLabel: "Save anyway",
        }))
      )
        return;
    }
    setBusy(true);
    setError(null);
    setMsg(null);
    // What is being sent, as the baseline it becomes once it is stored.
    const sentSnap = resultsSnap(rows.map((r) => ({ ...r, isNew: false })));
    try {
      const saved = await api.editResults(
        raceId,
        toResults(rows),
        pendingSprint ? { session: "SPRINT" } : pendingDiv2 ? { session: "DIV2" } : {}
      );
      if (pendingChild && saved?.raceId) {
        // The sprint has a row of its own now: move the picker onto it, so
        // the next edit (and the delete buttons) address the sprint itself.
        msgAfterSwitch.current = pendingDiv2
          ? "Division 2 results saved and standings recalculated."
          : "Sprint results saved and standings recalculated.";
        reloadRaces();
        setPick(saved.raceId);
        return;
      }
      // The swap is stored now; a second save must not point prevDriverId at a
      // row that no longer exists (that would drop the preserved race data).
      // The overwrite guard's baselines move along too, so saving again without
      // further edits doesn't re-ask about what was just written.
      setRows((rs) =>
        rs.map((r) => ({
          ...r,
          isNew: false,
          origDriverId: r.driverId,
          origName: r.name,
          origClass: r.carClass || "",
          origSub: r.subForTeamId || "",
          origPenalty: Number(r.penaltySeconds) || 0,
          origGrid: String(r.grid).trim(),
          origTime: r.time.trim(),
          origContacts: String(r.contacts).trim(),
          origLapsLed: String(r.lapsLed).trim(),
        }))
      );
      setBaseline((b) => ({ ...b, results: sentSnap }));
      // The seconds are in the classification now, so the reports that decided
      // them can stop asking for them. AFTER the save and never before: what is
      // stored on a report has to follow what is stored on the race, or a save
      // that failed would leave a penalty marked as entered and it would never
      // be typed again.
      //
      // Only for the drivers whose row actually CARRIES what was decided. A
      // steward who read the thread again and typed something else has not
      // entered that penalty, and saying they had would hide the disagreement
      // instead of showing it in the panel below.
      const entered = (penalties?.perDriver || []).filter(
        (g) =>
          g.driverId &&
          rows.some((row) => row.driverId === g.driverId && (Number(row.penaltySeconds) || 0) >= g.decided)
      );
      const settle = entered.flatMap((g) => g.reports.filter((x) => x.outstanding !== 0).map((x) => x.id));
      if (settle.length) {
        const res = await api.markReportPenaltiesApplied(raceId, settle).catch(() => null);
        if (res?.perDriver) setPenalties((p) => ({ ...(p || {}), perDriver: res.perDriver }));
      }
      setPrefilled([]);
      window.dispatchEvent(new Event(TODO_CHANGED_EVENT));
      setMsg(
        settle.length
          ? `Results saved and standings recalculated. ${settle.length} decided penalt${settle.length === 1 ? "y is" : "ies are"} now marked as entered.`
          : "Results saved and standings recalculated."
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  // Rename the round / fix its date — independent of the results below.
  async function saveDetails() {
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      const customPoints = parsePointsInput(meta.pointsTable);
      if (!customPoints.ok) throw new Error(customPoints.error);
      const sentMeta = detailsSnap(meta);
      await api.updateEvent(raceId, {
        track: meta.track,
        date: fromLocalInput(meta.date),
        ...qualiPayload(meta),
        raceFormat: meta.raceFormat,
        sprintLaps: meta.raceFormat === "SPRINT_FEATURE" && meta.sprintLaps !== "" ? meta.sprintLaps : null,
        raceLaps: meta.raceLaps === "" ? null : meta.raceLaps,
        pointsTable: customPoints.value,
        // Car classes of a multi-class race, "" = one field.
        carClasses: meta.carClasses.trim() || null,
        // NOT the highlights link: that is edited in Photos & Videos, and an
        // omitted key leaves it alone. Sending it from here would mean saving a
        // renamed track quietly wiped the video.
        info: meta.info || null,
      });
      setMsg("Race details saved.");
      setBaseline((b) => ({ ...b, details: sentMeta }));
      // The table and the honours follow the classes as they are now stored.
      // A class that went away takes itself off the rows that had it (the
      // server does the same to the stored results).
      const nowClasses = classesOf(meta.carClasses);
      setRaceClasses(nowClasses);
      setRows((rs) =>
        rs.map((r) => {
          const kept = nowClasses?.find((c) => c.toLowerCase() === String(r.carClass || "").toLowerCase()) || "";
          return { ...r, carClass: kept, origClass: kept };
        })
      );
      setClassHonours((h) => Object.fromEntries((nowClasses || []).map((c) => [c, h[c] || { ...EMPTY_HONOURS }])));
      reloadRaces(); // the round selector shows the new name
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  // Wipe only the stored RESULTS of the round — the race itself (date, track,
  // sign-ups, quali) stays on the calendar as "not run yet". Backup first.
  async function clearResults() {
    const race = (races || []).find((r) => r.id === raceId);
    const label = raceLabel(race);
    if (
      !(await ask({
        title: `Delete only the RESULTS of ${label}?`,
        body: `The race stays on the calendar as "not run yet"; standings recalculate without it. A backup is saved automatically first.`,
        danger: true,
        confirmLabel: "Delete results",
      }))
    )
      return;
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      await api.clearRaceResults(raceId);
      window.dispatchEvent(new Event(TODO_CHANGED_EVENT));
      setPick("");
      setRows([]);
      setMsg(`Results of ${label} deleted. The race is back on the calendar as upcoming.`);
      reloadRaces();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  // Remove the whole round, results included. The backend writes an automatic
  // backup first; standings recompute themselves from the remaining rounds.
  async function deleteRace() {
    const race = (races || []).find((r) => r.id === raceId);
    const label = raceLabel(race);
    if (
      !(await ask({
        title: `Delete ${label} and ALL its results?`,
        body: "Standings will recalculate without this round. A backup is saved automatically, so it can be restored if this was a mistake.",
        danger: true,
        confirmLabel: "Delete round",
      }))
    )
      return;
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      await api.deleteEvent(raceId, { force: true });
      window.dispatchEvent(new Event(TODO_CHANGED_EVENT));
      setPick("");
      setRows([]);
      setMsg(`${label} deleted. Standings updated.`);
      reloadRaces();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  // Manually recorded honours: pole and fastest lap of the round, each with
  // its own optional lap time, for the archive seasons where no imported data
  // exists to derive them from.
  async function saveHonours() {
    // One set per class on a multi-class race, else the race's own.
    const sets = raceClasses
      ? raceClasses.map((cls) => [cls, classHonours[cls] || EMPTY_HONOURS])
      : [[null, honours]];
    const bodies = [];
    for (const [cls, h] of sets) {
      const where = cls ? ` (${cls})` : "";
      const poleMs = lapInputToMs(h.poleTime);
      if (h.poleTime.trim() && poleMs == null) {
        setError(`Pole lap time${where} not readable. Use minutes:seconds, e.g. 1:23.456`);
        return;
      }
      const flMs = lapInputToMs(h.flTime);
      if (h.flTime.trim() && flMs == null) {
        setError(`Fastest lap time${where} not readable. Use minutes:seconds, e.g. 1:23.456`);
        return;
      }
      // With a qualifying session on file the pole is the session's and is
      // not sent at all: the server leaves the grid alone for a body without
      // poleDriverId, so saving the fastest lap cannot rewrite slot 1. A
      // multi-class race records a pole per class by hand either way.
      bodies.push({
        ...(cls ? { carClass: cls } : {}),
        ...(qualiPole && !cls ? {} : { poleDriverId: h.pole || null, poleTimeMs: h.pole ? poleMs : null }),
        fastestLapDriverId: h.fl || null,
        fastestLapMs: h.fl ? flMs : null,
      });
    }
    setBusy(true);
    setError(null);
    setMsg(null);
    const sentHonours = honoursSnap([honours, classHonours]);
    try {
      for (const body of bodies) await api.setRaceHonours(raceId, body);
      setMsg("Race honours saved.");
      setBaseline((b) => ({ ...b, honours: sentHonours }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  // Driver of the Day — the fan-favourite pick shown on the race facts.
  async function saveDotd() {
    setBusy(true);
    setError(null);
    setMsg(null);
    const sentDotd = dotdSnap(dotd, dotdBy);
    try {
      await api.setDriverOfTheDay(raceId, dotd || null, dotd ? dotdBy.trim() || null : null);
      setMsg(dotd ? "Driver of the Day saved." : "Driver of the Day cleared.");
      setBaseline((b) => ({ ...b, dotd: sentDotd }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  // Which parts hold edits that are not stored. Nothing counts while a round
  // is still loading: the table is being filled, not edited.
  const unsaved = loadingRace
    ? []
    : [
        resultsSnap(rows) !== baseline.results && "results",
        detailsSnap(meta) !== baseline.details && "race details",
        dotdSnap(dotd, dotdBy) !== baseline.dotd && "Driver of the Day",
        honoursSnap([honours, classHonours]) !== baseline.honours && "honours",
      ].filter(Boolean);
  useUnsavedGuard(unsaved.length > 0, `Edit Results (${unsaved.join(", ")})`);
  const resultsDirty = unsaved.includes("results");

  // Another round in the picker replaces everything on screen, so it asks
  // first like leaving the tab does.
  async function changeRound(value) {
    if (value === pick) return;
    if (!(await confirmLeave(ask))) return;
    pickRound(value, value ? sharedIdOf(value) : "");
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm font-semibold text-medium" htmlFor="admin-edit-race">Race</label>
        <select id="admin-edit-race" className="input max-w-xs" value={pick} onChange={(e) => changeRound(e.target.value)}>
          <option value="">Select a round…</option>
          {pickerEntries.map((e) => (
            <option key={e.value} value={e.value}>
              {e.label}
            </option>
          ))}
        </select>
      </div>

      {error && <ErrorBox message={error} />}
      {msg && <Notice kind="success">{msg}</Notice>}

      {raceId && !pendingChild && (
        <div className="card flex flex-wrap items-end gap-3 p-4">
          <Field label="Track name" tone="plain">
            <input className="input min-w-56" value={meta.track}
              onChange={(e) => setMeta({ ...meta, track: e.target.value })}
              placeholder="e.g. COTA" />
          </Field>
          <Field label="Date & time" tone="plain">
            <input className="input" type="datetime-local" value={meta.date}
              onChange={(e) => setMeta({ ...meta, date: e.target.value })} />
          </Field>
          <Field label="Race day" tone="plain">
            <select className="input w-56" value={meta.raceFormat}
              onChange={(e) =>
                setMeta({ ...meta, raceFormat: e.target.value, sprintLaps: e.target.value === "SINGLE" ? "" : meta.sprintLaps })}>
              <option value="SINGLE">One race</option>
              <option value="SPRINT_FEATURE">Feature + sprint race</option>
            </select>
          </Field>
          <QualiInput key={raceId} className="w-56" value={meta} onChange={(patch) => setMeta({ ...meta, ...patch })} />
          <Field label={meta.raceFormat === "SPRINT_FEATURE" ? "Feature laps" : "Race laps"} tone="plain">
            <input className="input w-32" type="number" min="1" value={meta.raceLaps}
              onChange={(e) => setMeta({ ...meta, raceLaps: e.target.value })} />
          </Field>
          {meta.raceFormat === "SPRINT_FEATURE" && (
            <Field label="Sprint laps" tone="plain">
              <input className="input w-32" type="number" min="1" value={meta.sprintLaps}
                onChange={(e) => setMeta({ ...meta, sprintLaps: e.target.value })} />
            </Field>
          )}
          <Field className="w-full" label="Custom points for this round (optional)" tone="plain">
            <RacePointsInput value={meta.pointsTable} onChange={(v) => setMeta({ ...meta, pointsTable: v })} />
          </Field>
          <ClassesInput value={meta.carClasses} onChange={(v) => setMeta({ ...meta, carClasses: v })} />
          <Field className="w-full" label="Details (rules, mods, links… shown in the Discord post and on the site)" tone="plain">
            <textarea className="input min-h-20" value={meta.info}
              onChange={(e) => setMeta({ ...meta, info: e.target.value })} />
          </Field>
          <button className="btn-secondary" disabled={busy || !meta.track.trim()} onClick={saveDetails}>
            Save details
          </button>
          <span className="pb-2 text-xs text-light">
            Renames the round everywhere; format &amp; details feed the announcement. Results stay untouched.
          </span>
        </div>
      )}

      {savedRows.length > 0 && (
        <div className="card flex flex-wrap items-end gap-3 p-4">
          <Field label="Driver of the Day" tone="plain">
            <select className="input min-w-56" value={dotd} onChange={(e) => setDotd(e.target.value)}>
              <option value="">None</option>
              {savedRows.map((r) => (
                <option key={r.driverId} value={r.driverId}>{r.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Picked by" tone="plain">
            <input
              className="input min-w-48"
              type="text"
              placeholder="e.g. the round's streamer"
              value={dotdBy}
              onChange={(e) => setDotdBy(e.target.value)}
              disabled={!dotd}
            />
          </Field>
          <button className="btn-secondary" disabled={busy} onClick={saveDotd}>
            Save pick
          </button>
          <span className="pb-2 text-xs text-light">Shown as the fan-favourite card on the race facts, with credit to whoever picked it.</span>
        </div>
      )}

      {savedRows.length > 0 && raceClasses && (
        <ClassHonoursCard
          classes={raceClasses}
          rows={savedRows}
          value={classHonours}
          onChange={setClassHonours}
          busy={busy}
          onSave={saveHonours}
        />
      )}

      {savedRows.length > 0 && !raceClasses && (
        <div className="card flex flex-wrap items-end gap-3 p-4">
          {qualiPole ? (
            <Field label="Pole position" tone="plain">
              <div
                className="input min-w-48 cursor-default bg-surface2 text-medium"
                title="Taken from the imported qualifying session (Quali tab). Replace or remove the session to change it."
              >
                {qualiPole.name}
                {qualiPole.bestLapMs ? <span className="ml-2 font-mono text-xs text-light">{msToLapInput(qualiPole.bestLapMs)}</span> : null}
                <span className="ml-2 font-mono text-[10px] uppercase tracking-wider text-light">from qualifying</span>
              </div>
            </Field>
          ) : (
            <>
              <Field label="Pole position" tone="plain">
                <select
                  className="input min-w-48"
                  value={honours.pole}
                  onChange={(e) => setHonours({ ...honours, pole: e.target.value })}
                >
                  <option value="">Not on record</option>
                  {savedRows.map((r) => (
                    <option key={r.driverId} value={r.driverId}>{r.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Pole lap time (optional)" tone="plain">
                <input
                  className="input w-36"
                  type="text"
                  placeholder="1:23.456"
                  value={honours.poleTime}
                  onChange={(e) => setHonours({ ...honours, poleTime: e.target.value })}
                  disabled={!honours.pole}
                />
              </Field>
            </>
          )}
          <Field label="Fastest lap" tone="plain">
            <select
              className="input min-w-48"
              value={honours.fl}
              onChange={(e) => setHonours({ ...honours, fl: e.target.value })}
            >
              <option value="">Not on record</option>
              {savedRows.map((r) => (
                <option key={r.driverId} value={r.driverId}>{r.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Fastest lap time (optional)" tone="plain">
            <input
              className="input w-36"
              type="text"
              placeholder="1:23.456"
              value={honours.flTime}
              onChange={(e) => setHonours({ ...honours, flTime: e.target.value })}
              disabled={!honours.fl}
            />
          </Field>
          <button className="btn-secondary" disabled={busy} onClick={saveHonours}>
            Save honours
          </button>
          <span className="pb-2 text-xs text-light">
            {qualiPole
              ? "The pole is the fastest driver of the imported qualifying session, everywhere on the site — a reverse-grid start is not a pole. "
              : "For old rounds without imported data: pole and fastest lap count towards the driver profiles, the Hall of Fame and this race’s page. "}
            Lap times are optional. The pole lap shows on the race facts; a fastest lap with a time also joins the
            track records.
          </span>
        </div>
      )}

      {/* Hand entry. For a round with nothing stored this is the whole
          story: there was no result file to import, so the classification is
          typed in here and saved like any other. For an imported round it is
          the way to add a driver the file did not have. */}
      {raceId && !loadingRace && !(rows.length === 0 && error) && (
        <div className="card space-y-3 p-4">
          {rows.length === 0 ? (
            <>
              <div className="text-sm font-bold text-dark">
                {pendingSprint
                  ? "No sprint results stored for this round"
                  : pendingDiv2
                    ? "No Division 2 results stored for this round"
                    : "No results stored for this round"}
              </div>
              <p className="text-xs text-light">
                Nothing has been imported for it. If there is no result file to import (the race was run
                without a server export, or the file is lost), type the classification in by hand: add the
                drivers who raced, in finishing order, set anyone who retired to DNF, and save. Points, the
                Tier 2 re-ranking and the standings are worked out from the finishing positions exactly as for
                an imported race. Grid, race times, contacts and laps led are optional and can be left blank.
                {pendingSprint &&
                  " The sprint scores the same points as the feature race, added to this round. Its classification is created on the first save and then has its own entry in the picker, next to the feature race."}
              </p>
            </>
          ) : (
            <div className="text-sm font-bold text-dark">Add a driver to the results</div>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Driver" tone="plain">
              <select
                aria-label="Add a driver to the results"
                className="input min-w-56"
                value=""
                disabled={busy || unlisted.length === 0}
                onChange={(e) => addDriver(e.target.value)}
              >
                <option value="">
                  {unlisted.length === 0 ? "Everyone in the season is listed" : "Pick a driver to add…"}
                </option>
                {unlisted.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}{d.teamName ? ` · ${d.teamName}` : ""}
                  </option>
                ))}
              </select>
            </Field>
            {raceClasses && (
              <Field label="Into class" tone="plain">
                <select
                  className="input w-32"
                  value={addClass || raceClasses[0]}
                  onChange={(e) => setAddClass(e.target.value)}
                >
                  {raceClasses.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </Field>
            )}
            {rows.length === 0 && unlistedGrid.length > 0 && (
              <button type="button" className="btn-secondary" disabled={busy} onClick={addGrid}>
                Add the whole grid ({unlistedGrid.length} drivers)
              </button>
            )}
            <span className="pb-2 text-xs text-light">
              {raceClasses
                ? "Each class counts its own positions. Pick the class, then its drivers in finishing order: the first pick of a class is its P1."
                : rows.length === 0
                ? "Picking drivers one by one numbers them in the order you pick them — first pick is P1. Adding the whole grid leaves the finish blank to fill in; remove anyone who was not there with the × on their row."
                : "The new row goes at the bottom with the next free finishing position; nothing is stored until you save."}
            </span>
          </div>
        </div>
      )}

      {rows.length > 0 && (
        <>
          <div className="card overflow-x-auto">
            {/* A multi-class race has one column more: the table then scrolls
                sideways rather than squeezing the status and team pickers. */}
            <table className={`w-full text-sm ${raceClasses ? "min-w-max" : ""}`}>
              <thead>
                <tr className="border-b border-border bg-surface2 text-left text-light">
                  <th className="px-3 py-2">Driver</th>
                  {raceClasses && (
                    <th className="px-3 py-2" title="The class this car raced in. Positions and points count within the class.">Class</th>
                  )}
                  <th
                    className="px-3 py-2 w-20 text-center"
                    title={raceClasses ? "Finishing position: in the class, or overall (only the order within each class counts)" : "Raw finishing position from the race"}
                  >
                    Finish
                  </th>
                  <th className="px-3 py-2 w-20 text-center" title="Starting position. 1 = pole, same as the Race honours card above. Powers the biggest-climber fact and the positions-gained stats.">Grid</th>
                  <th className="px-3 py-2 text-center" title="The winner's full race time (45:12.345 or 1:02:03.456); everyone else a gap behind them (+12.345) or a full time. Fills the Time column, the gaps and the winning-margin fact on the race page.">Time / Gap</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Team (this race)</th>
                  <th
                    className="px-3 py-2 text-center"
                    title="Time penalty in seconds (e.g. 5 or 10), added to the driver's race time. The final order & points update live in the preview below."
                  >
                    Penalty (sec)
                  </th>
                  <th className="px-3 py-2 w-20 text-center" title="Car-to-car contacts in the race. Powers the most-incidents fact and the clean-driving stats.">Contacts</th>
                  <th className="px-3 py-2 w-20 text-center" title="Laps spent in the lead. Powers the most-laps-led fact and the career stats.">Laps led</th>
                  <th className="w-8 px-2 py-2"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  // Everyone already in the results can't be picked a second time.
                  const swapOptions = unlisted;
                  return (
                  <tr key={r.rowKey} className="border-b border-border last:border-0">
                    <td className="px-3 py-2">
                      <select
                        aria-label={`Driver on the result currently credited to ${r.name}`}
                        className="input min-w-40 py-1 font-semibold"
                        title="Wrong person on this result? Pick who actually drove. Finish, penalty and race data stay with the row."
                        value={r.driverId}
                        onChange={(e) => swapDriver(i, e.target.value)}
                      >
                        <option value={r.driverId}>{r.name}</option>
                        {swapOptions.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}{d.teamName ? ` · ${d.teamName}` : ""}
                          </option>
                        ))}
                      </select>
                    </td>
                    {raceClasses && (
                      <td className="px-3 py-2">
                        <select
                          aria-label={`Class for ${r.name}`}
                          className={`input w-20 py-1 ${raceClasses.includes(r.carClass) ? "" : "border-bad"}`}
                          value={raceClasses.includes(r.carClass) ? r.carClass : ""}
                          onChange={(e) => setRow(i, { carClass: e.target.value })}
                        >
                          <option value="">Pick…</option>
                          {raceClasses.map((c) => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                        </select>
                      </td>
                    )}
                    <td className="px-3 py-2">
                      <input
                        aria-label={`Finish position for ${r.name}`}
                        className="input w-16 py-1 text-center"
                        value={r.position}
                        onChange={(e) => setRow(i, { position: e.target.value })}
                      />
                    </td>
                    <td className="px-3 py-2 text-center">
                      {/* text + numeric keypad instead of type="number": the
                          browser's spin arrows covered two-digit values */}
                      <input
                        aria-label={`Grid position for ${r.name}`}
                        className="input w-14 py-1 text-center"
                        type="text"
                        inputMode="numeric"
                        value={r.grid}
                        onChange={(e) => setRow(i, { grid: e.target.value })}
                      />
                    </td>
                    <td className="px-3 py-2 text-center">
                      <input
                        aria-label={`Time or gap for ${r.name}`}
                        className="input w-32 py-1 text-center font-mono text-xs"
                        placeholder={String(r.position).trim() === "1" ? "45:12.345" : "+12.345"}
                        value={r.time}
                        onChange={(e) => setRow(i, { time: e.target.value })}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <select aria-label={`Status for ${r.name}`} className="input py-1" value={r.status} onChange={(e) => setRow(i, { status: e.target.value })}>
                        {STATUSES.map((s) => (
                          <option key={s}>{s}</option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-2">
                      <select
                        aria-label={`Team this race for ${r.name}`}
                        className="input py-1"
                        value={r.subForTeamId}
                        onChange={(e) => setRow(i, { subForTeamId: e.target.value })}
                      >
                        <option value="">
                          {r.ownTeamName ? `Own team · ${r.ownTeamName}` : "Driver’s own team"}
                        </option>
                        {(teams || [])
                          .filter((t) => (isDiv2 ? t.tier === 3 : t.tier === 1 || t.tier === 2))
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
                    </td>
                    <td className="px-3 py-2 text-center">
                      <input
                        aria-label={`Penalty in seconds for ${r.name}`}
                        className="input w-16 py-1 text-center"
                        type="number"
                        min="0"
                        step="5"
                        value={r.penaltySeconds}
                        onChange={(e) => setRow(i, { penaltySeconds: e.target.value })}
                      />
                    </td>
                    <td className="px-3 py-2 text-center">
                      <input
                        aria-label={`Contacts for ${r.name}`}
                        className="input w-14 py-1 text-center"
                        type="text"
                        inputMode="numeric"
                        value={r.contacts}
                        onChange={(e) => setRow(i, { contacts: e.target.value })}
                      />
                    </td>
                    <td className="px-3 py-2 text-center">
                      <input
                        aria-label={`Laps led for ${r.name}`}
                        className="input w-14 py-1 text-center"
                        type="text"
                        inputMode="numeric"
                        value={r.lapsLed}
                        onChange={(e) => setRow(i, { lapsLed: e.target.value })}
                      />
                    </td>
                    <td className="px-2 py-2 text-center">
                      {/* Only hand-added rows can be taken out here; a stored
                          result is removed through "Delete results" below. */}
                      {r.isNew && (
                        <button
                          type="button"
                          className="rounded px-2 py-0.5 text-lg leading-none text-light transition hover:bg-red-500/10 hover:text-bad"
                          title="Remove this row (it is not saved yet)"
                          aria-label={`Remove ${r.name} from the results`}
                          onClick={() => removeRow(i)}
                        >
                          ×
                        </button>
                      )}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-light">
            Wrong person on a result? Pick who actually drove in the{" "}
            <span className="font-semibold text-medium">Driver</span> column: the finish, penalty, race team and
            captured race data stay with the row, only the name changes.
            Enter each driver&rsquo;s <span className="font-semibold text-medium">raw finishing position</span> in
            &ldquo;Finish&rdquo;. <span className="font-semibold text-medium">Penalty (sec)</span> is a time penalty
            in seconds. It&rsquo;s added to the driver&rsquo;s race time and the field is re-sorted, so they drop
            behind everyone now ahead on time. (Needs imported race times; rounds without them can&rsquo;t be
            re-sorted.) The final order, points and the championship update live below before you save.
          </p>
          <p className="text-xs text-light">
            <span className="font-semibold text-medium">Grid</span>,{" "}
            <span className="font-semibold text-medium">Time / Gap</span>,{" "}
            <span className="font-semibold text-medium">Contacts</span> and{" "}
            <span className="font-semibold text-medium">Laps led</span> can be filled in by hand for old rounds:
            grid positions power the biggest-climber fact and the positions-gained stats (grid 1 is the pole, the
            same value as the Race honours card), times fill the Time column, the gaps and the winning margin
            (winner: full time like 45:12.345, everyone else a gap like +12.345), contacts and laps led feed the
            most-incidents and most-laps-led facts. Entering times never changes the saved finishing order; only
            a time penalty re-sorts.
          </p>

          {/* What the stewards decided, against what is actually in the table
              above. The editor fills the outstanding seconds into the penalty
              column when a round is opened; this is the receipt for that, and
              the one thing between "we agreed five seconds" and a championship
              that never heard about them. */}
          <StewardPenalties data={penalties} rows={rows} prefilled={prefilled} onFill={fillPenalties} />

          {/* The preview prices a round's main classification; a Division 2
              race is scored in its own table, which it does not know. */}
          {!isDiv2 && (
            <RacePreview request={{ raceId, results: toResults(rows), session: pendingSprint ? "SPRINT" : undefined }} />
          )}

          {/* The save, pinned to the bottom of the screen for as long as the
              editor is. The table and the preview under it run to several
              screens on a full grid, and the button used to sit at the very
              end of them while its answer ("saved", or why not) appeared at
              the very top: a save meant scrolling down to press it and back up
              to find out whether it had worked. The answer is repeated here,
              next to the button, and the notices up top stay for whoever is
              up there.
              Locked while the picked round is still loading: the table is empty
              or half-swapped at that moment, and saving it would write that
              state onto the race. */}
          <div className="sticky bottom-4 z-20 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border bg-card p-3 shadow-lg sm:p-4">
            <button className="btn-primary" onClick={save} disabled={busy || loadingRace}>
              {busy ? "Saving…" : loadingRace ? "Loading round…" : "Save results"}
            </button>
            <div className="min-w-0 flex-1 text-sm" aria-live="polite">
              {error ? (
                <span className="line-clamp-2 font-medium text-bad">{error}</span>
              ) : unsaved.length ? (
                <span className="line-clamp-2">
                  <UnsavedHint dirty />
                  <span className="ml-2 text-xs text-light">
                    {resultsDirty
                      ? unsaved.length > 1
                        ? `Results, plus ${unsaved.filter((u) => u !== "results").join(", ")} (saved with their own buttons above).`
                        : "Nothing is stored until you save."
                      : `${unsaved.join(", ")}: saved with their own buttons above.`}
                  </span>
                </span>
              ) : msg ? (
                <span className="line-clamp-2 font-medium text-ok">{msg}</span>
              ) : (
                <span className="text-xs text-light">No unsaved changes.</span>
              )}
            </div>
          </div>
        </>
      )}

      {raceId && !pendingChild && (
        <div className="card divide-y divide-border border-red-500/40">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <div className="text-sm font-bold text-dark">Delete results only</div>
              <p className="text-xs text-light">
                Wipes the stored classification, but the race itself stays on the calendar (date, sign-ups
                and qualifying included), ready for a fresh import. A backup is saved automatically first.
              </p>
            </div>
            <button
              type="button"
              className="transition btn-secondary shrink-0 border-red-500/50 text-bad hover:bg-red-500/10"
              disabled={busy}
              onClick={clearResults}
            >
              Delete results
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <div className="text-sm font-bold text-dark">Delete this race</div>
              <p className="text-xs text-light">
                Removes the round with all its results; the championship recalculates without it. A backup is
                saved automatically first. Linked replay downloads stay available, they just lose the race link.
              </p>
            </div>
            <button
              type="button"
              className="transition btn-secondary shrink-0 border-red-500/50 text-bad hover:bg-red-500/10"
              disabled={busy}
              onClick={deleteRace}
            >
              Delete race
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// --- DRIVERS ---------------------------------------------------------------
// The all-time driver database the search fields below are fed from, plus the
// switch that widens it to every series on the site.
//
// Off by default, and that is the point: inside a running league a hit from
// another series is noise. A NEW series is the opposite case — its own database
// is empty, because none of these people have raced in it yet, and typing the
// grid in by hand throws away exactly what this search exists to carry over
// (photo, flag, the Steam id the result import matches on, and the person link
// that keeps one driver's career in one place).
//
// One switch per tab rather than per field: building a grid means adding
// several people in a row, and ticking the same box for every seat is not a
// decision, it is a chore.
function useDriverDb() {
  const [allSeries, setAllSeries] = useState(false);
  const db = useApi(useCallback(() => api.adminDriverDb(allSeries), [allSeries]));
  return { entries: db.data?.entries, reload: db.reload, allSeries, setAllSeries };
}

// Search-to-add field: type a few letters, pick a person from the driver
// database, and they land in this team of the edited season — identity (photo,
// flag, Steam ID) and career link included.
//
// With no `team` it adds to the season's Reserve pool instead (pass seasonId).
// A season that is still being built has no teams, and the seat-by-seat form
// therefore had nowhere to live: naming who is racing had to wait until the
// grid was invented. The pool takes them, and the roster list moves them into a
// car when there is one.
function DbSeatSearch({ team, seasonId, db, rosterNames, onAdded, onError, autoFocus = false, placeholder, allSeries, onAllSeriesChange }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const target = team?.name || "the Reserve pool";
  const query = q.trim().toLowerCase();
  const hits = query
    ? (db || [])
        .filter((e) => e.name.toLowerCase().includes(query) && !rosterNames.has(e.name.trim().toLowerCase()))
        .slice(0, 6)
    : [];
  async function add(entry) {
    setBusy(true);
    try {
      const res = await api.addDriverFromDb(entry.sourceDriverId, team?.id || null, seasonId || null);
      setQ("");
      onAdded(
        res?.movedFromReserve
          ? `${entry.name} moved from the Reserve pool to ${target} (sign-ups kept).`
          : `${entry.name} added to ${target}.`
      );
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="relative mt-1.5">
      <input
        aria-label={placeholder || `Add to ${target} from the driver database…`}
        className="input w-full py-1.5 text-xs"
        placeholder={placeholder || `Add to ${target} from the driver database…`}
        value={q}
        autoFocus={autoFocus}
        onChange={(e) => setQ(e.target.value)}
        disabled={busy || !db}
      />
      {query && db && (
        <div className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-border bg-card shadow-xl shadow-ink/10">
          {hits.length > 0 ? (
            <ul>
              {hits.map((e) => (
                <li key={e.key}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => add(e)}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition hover:bg-surface2"
                  >
                    <DriverAvatar name={e.name} photoUrl={e.photoUrl} size={24} />
                    <span className="min-w-0 flex-1 truncate font-semibold text-dark">{e.name}</span>
                    {/* Only set for somebody this series has never seen — "S8,
                        Ferrari" says nothing without the league it happened in. */}
                    {e.seriesName && (
                      <span className="shrink-0 rounded bg-brand/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-brand">
                        {e.seriesName}
                      </span>
                    )}
                    <span className="shrink-0 font-mono text-[10px] text-faint">
                      {e.lastTeamName ? `${e.lastTeamName} · ` : ""}S{e.lastSeasonNumber} · {e.starts} starts
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-3 py-2 text-xs text-light">
              Nobody in the database matches (or they&rsquo;re already on this season&rsquo;s roster).{" "}
              {allSeries || !onAllSeriesChange
                ? 'Use "Add driver" for a brand-new name.'
                : "Tick the box below to look in the other series too."}
            </div>
          )}
          {onAllSeriesChange && (
            <label className="flex cursor-pointer items-center gap-2 border-t border-border bg-surface2/60 px-3 py-2 text-[11px] font-semibold text-medium">
              <input
                type="checkbox"
                className="h-3.5 w-3.5 accent-primary"
                checked={!!allSeries}
                onChange={(e) => onAllSeriesChange(e.target.checked)}
              />
              Also search drivers from other series
            </label>
          )}
        </div>
      )}
    </div>
  );
}

// --- BRING A WHOLE FIELD OVER ------------------------------------------------
// The roster builder for a season that is still an empty page.
//
// The seat-by-seat search lives inside a team, which is right once the grid
// exists and useless before it does: a new series starts with no teams, so
// there was nowhere to say who is driving. This takes a season — any season of
// any series — and puts its drivers in this one's Reserve pool, either the
// whole field in one press or one person at a time. Assigning them cars is the
// roster list's job, once there are cars.
//
// The pool rather than a team on purpose: "who is racing" is a different
// question from "for whom", and it is the one that gets answered first.
function DriverIntake({ seasonId, seasonName, db, rosterNames, allSeries, onAllSeriesChange, onDone, onError }) {
  const seasons = useApi(useCallback(() => api.adminSeasonsAllSeries(), []));
  const [from, setFrom] = useState("");
  const [busy, setBusy] = useState(false);
  // Anything with drivers on it except the season being edited, newest first
  // per series — "who races there now" is almost always the top entry.
  const sources = (seasons.data || []).filter((s) => s.id !== seasonId && (s._count?.drivers || 0) > 0);
  const picked = sources.find((s) => s.id === from) || null;
  // A special event invites the league as it races today: the current season
  // of every championship, active drivers only. Somebody who drives in both
  // the Friday and the Sunday series comes over once (the person link says
  // they are one person, and the endpoint skips who is here already).
  const target = (seasons.data || []).find((s) => s.id === seasonId) || null;
  const leagueSources =
    target?.seriesKind === "event"
      ? (seasons.data || []).filter(
          (s) => s.isActive && s.seriesId && s.seriesId !== target.seriesId && s.seriesKind !== "event"
        )
      : [];

  async function bringLeague() {
    setBusy(true);
    try {
      let created = 0;
      let already = 0;
      for (const src of leagueSources) {
        const r = await api.cloneDrivers(seasonId, src.id, true, { onlyActive: true });
        created += r.created || 0;
        already += (r.skipped || []).length;
      }
      onDone(
        `${created} driver(s) from ${leagueSources.map((s) => s.seriesName || s.name).join(" + ")} added to the ` +
          `Reserve pool of ${seasonName || "this event"}.` +
          (already ? ` ${already} were on the roster already (or race in both series).` : "")
      );
    } catch (e) {
      onError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function bringAll() {
    if (!picked) return;
    setBusy(true);
    try {
      const r = await api.cloneDrivers(seasonId, picked.id, true);
      const already = (r.skipped || []).length;
      onDone(
        `${r.created} driver(s) from ${picked.seriesName ? `${picked.seriesName} ` : ""}${picked.name} added to the ` +
          `Reserve pool of ${seasonName || "this season"}.` +
          (already ? ` ${already} were on the roster already.` : "") +
          (r.created ? " Move them into their teams from the list below." : "")
      );
    } catch (e) {
      onError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card space-y-4 p-5">
      <CardHead eyebrow="Drivers" title="Bring a field over" />
      <p className="text-sm text-light">
        Take the drivers of another season into this one&rsquo;s Reserve pool, the other series included, with their
        photo, flag, racing number and the Steam id the result import matches on. Everyone keeps their career: the
        new entry is linked to the person it came from. Nobody is added twice, so pressing it again is safe.
      </p>
      {leagueSources.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-brand/30 bg-brand/5 px-3 py-2.5">
          <p className="min-w-0 flex-1 text-sm text-medium">
            <span className="font-semibold text-dark">Special event:</span> everyone racing in{" "}
            {leagueSources.map((s) => `${s.seriesName} (${s.name})`).join(" and ")} right now, each person once.
          </p>
          <button className="btn-primary px-4 py-1.5 text-sm" disabled={busy} onClick={bringLeague}>
            {busy ? "Adding…" : "Bring the whole league"}
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Season to take the drivers from"
          className="input max-w-xs py-1.5 text-sm"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          disabled={busy || seasons.loading}
        >
          <option value="">Take the drivers from…</option>
          {sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.seriesName ? `${s.seriesName} · ` : ""}
              {s.name} ({s._count.drivers} drivers)
            </option>
          ))}
        </select>
        <button className="btn-primary px-4 py-1.5 text-sm" disabled={busy || !picked} onClick={bringAll}>
          {busy ? "Adding…" : picked ? `Add all ${picked._count.drivers}` : "Add all"}
        </button>
      </div>
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-faint">Or one at a time</p>
        <DbSeatSearch
          seasonId={seasonId}
          db={db}
          rosterNames={rosterNames}
          allSeries={allSeries}
          onAllSeriesChange={onAllSeriesChange}
          placeholder="Search the driver database…"
          onAdded={onDone}
          onError={onError}
        />
      </div>
    </div>
  );
}

function Drivers() {
  const ask = useAsk();
  const { current: season } = useSeason();
  const { data: teams, reload } = useApi(useCallback(() => api.teams(), []));
  // The driver database feeding the per-team search fields (see useDriverDb).
  const driverDb = useDriverDb();
  // Known login accounts, to verify hand-entered Discord IDs on the spot.
  const { data: membersData } = useApi(useCallback(() => api.adminMembers(), []));
  const [form, setForm] = useState({ name: "", discordName: "", teamId: "", tier: 2 });
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // Which team's roster is unfolded — one at a time keeps the list scannable.
  const [openTeam, setOpenTeam] = useState(null);
  // A search across every team's roster: the Reserve pool alone runs past a
  // hundred entries, and "find that one reserve" was a scroll through all of
  // them. While a query is typed, every team with a hit is unfolded and shows
  // only its hits (name, Discord name, Discord id or Steam id).
  const [rosterQuery, setRosterQuery] = useState("");
  // Ticked drivers for bulk removal (ids survive folding teams open/closed).
  const [selected, setSelected] = useState(() => new Set());
  // The chips over the roster: one tier (or any), plus any of "inactive",
  // "no Discord id", "no Steam id" at once. Like the search, any of them
  // unfolds every team with a hit.
  const [tierFilter, setTierFilter] = useState(null);
  const [flags, setFlags] = useState(() => new Set());
  // The one roster row whose drawer (role, remove, the two ids) is open.
  const [expanded, setExpanded] = useState(null);

  const accounts = new Map(((membersData && membersData.members) || []).map((m) => [String(m.discordId), m]));
  const allDrivers = (teams || []).flatMap((t) => t.drivers.map((d) => ({ ...d, teamName: t.name, teamLabel: teamLabel(t) })));

  async function create(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      // The permanent technical id is generated server-side from the name.
      const body = {
        name: form.name.trim(),
        discordName: form.discordName.trim() || form.name.trim(),
        teamId: form.teamId,
        tier: Number(form.tier),
      };
      await api.createDriver(body);
      setMsg(`Driver ${form.name} created.`);
      setForm({ name: "", discordName: "", teamId: "", tier: 2 });
      reload();
    } catch (err) {
      // Same name already on this season's roster (often the Reserve row the
      // attendance sign-up auto-created): the backend asks before creating a
      // twin — usually the right move is to move the existing entry instead.
      if (err.data?.needsConfirm) {
        if (await ask({ title: "Create this driver anyway?", body: err.message, confirmLabel: "Create driver" })) {
          try {
            await api.createDriver({
              name: form.name.trim(),
              discordName: form.discordName.trim() || form.name.trim(),
              teamId: form.teamId,
              tier: Number(form.tier),
              force: true,
            });
            setMsg(`Driver ${form.name} created.`);
            setForm({ name: "", discordName: "", teamId: "", tier: 2 });
            reload();
          } catch (e2) { setError(e2.message); }
        }
      } else setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function patchDriver(d, patch) {
    setBusy(true); setError(null); setMsg(null);
    try { await api.updateDriver(d.id, patch); reload(); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  // A team change is a transfer with a ROUND on it, so the dropdown does not
  // save anything by itself: it opens the dialog with that team preselected.
  // The dialog is where the round is chosen and where the consequences are
  // shown, because a transfer backdated into rounds already driven moves real
  // championship points and must never happen on a stray click.
  const [transfer, setTransfer] = useState(null);

  // Remove a driver row from THIS season. The backend refuses outright when the
  // row has race results, and otherwise answers with a summary of what hangs on
  // it (attendance answers, market entries) — that summary IS the confirm text,
  // so the admin decides with the real numbers in front of them.
  async function removeDriver(d) {
    setBusy(true); setError(null); setMsg(null);
    try {
      await api.deleteDriver(d.id);
      setMsg(`${d.name} removed from this season.`);
      reload(); driverDb.reload();
    } catch (err) {
      if (err.data?.needsConfirm) {
        if (await ask({ title: "Remove this driver?", body: err.message, danger: true, confirmLabel: "Remove driver" })) {
          try {
            const out = await api.deleteDriver(d.id, true);
            setMsg(
              out.demoted
                ? `${d.name} moved to the Reserve pool. Their attendance answers are kept.`
                : `${d.name} removed from this season.`
            );
            reload(); driverDb.reload();
          } catch (e2) { setError(e2.message); }
        }
      } else setError(err.message);
    } finally { setBusy(false); }
  }

  // Tick/untick a whole team's roster in one go (feeds the same bulk-removal
  // bar as the single checkboxes).
  function toggleTeam(t) {
    setSelected((prev) => {
      const next = new Set(prev);
      const all = t.drivers.every((d) => next.has(d.id));
      t.drivers.forEach((d) => (all ? next.delete(d.id) : next.add(d.id)));
      return next;
    });
  }

  function toggleSelected(id) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  // Bulk removal: first call reports per driver what would happen; that report
  // becomes ONE confirm for the whole batch. Drivers with race results are
  // named as protected and simply skipped, so mixing them in is harmless.
  async function removeSelected() {
    const ids = [...selected];
    if (!ids.length) return;
    setBusy(true); setError(null); setMsg(null);
    try {
      await api.bulkDeleteDrivers(ids);
    } catch (err) {
      if (err.data?.needsConfirm && err.data.drivers) {
        const rows = err.data.drivers;
        const blocked = rows.filter((r) => r.blocked);
        const going = rows.filter((r) => !r.blocked);
        const lines = going.map((r) => {
          if (r.demote)
            return `• ${r.name} (${r.team || "no team"}): has ${r.rsvps} attendance answer(s), so they move to the Reserve pool instead (answers kept)`;
          const bits = [];
          if (r.rsvps > 0) bits.push(`${r.rsvps} attendance answer(s)`);
          if (r.marketEntries > 0) bits.push(`${r.marketEntries} market entr${r.marketEntries === 1 ? "y" : "ies"}`);
          return `• ${r.name} (${r.team || "no team"})${bits.length ? `: also deletes ${bits.join(", ")}` : ""}`;
        });
        const text =
          (going.length
            ? `Remove ${going.length} driver(s) from ${going[0].season || "this season"}?\n\n${lines.join("\n")}\n\nTheir entries in other seasons are not touched.`
            : "None of the selected drivers can be deleted.") +
          (blocked.length
            ? `\n\nProtected (have race results, will be skipped): ${blocked.map((r) => r.name).join(", ")}`
            : "");
        if (
          going.length &&
          (await ask({
            title: "Remove the selected drivers?",
            body: text,
            danger: true,
            confirmLabel: "Remove drivers",
          }))
        ) {
          try {
            const out = await api.bulkDeleteDrivers(ids, true);
            setMsg(
              [
                out.removed.length ? `${out.removed.length} driver(s) removed.` : null,
                out.demoted?.length ? `Moved to Reserve (attendance kept): ${out.demoted.join(", ")}.` : null,
                out.blocked.length ? `Skipped (have results): ${out.blocked.join(", ")}.` : null,
              ]
                .filter(Boolean)
                .join(" ") || "Nothing changed."
            );
            setSelected(new Set());
            reload(); driverDb.reload();
          } catch (e2) { setError(e2.message); }
        } else if (!going.length) {
          setError(`These drivers have race results and cannot be deleted: ${blocked.map((r) => r.name).join(", ")}`);
        }
      } else setError(err.message);
    } finally { setBusy(false); }
  }

  // Teams with their drivers — grouped by team, ordered Tier 1 → Tier 2 →
  // Reserve. (Tier values are 1, 2, 0, so we rank them explicitly to keep
  // Reserve last instead of first.)
  const tierRank = (tier) => (tier === 1 ? 0 : tier === 2 ? 1 : tier === 3 ? 2 : 3);
  const teamGroups = [...(teams || [])].sort(
    (a, b) => tierRank(a.tier) - tierRank(b.tier) || a.name.localeCompare(b.name)
  );
  // Everybody with a seat of their own, by name: who a reserve's "only when
  // one of these is out" rule can name.
  const seatedDrivers = allDrivers.filter((d) => d.tier !== 0).sort((a, b) => a.name.localeCompare(b.name));
  const q = rosterQuery.trim().toLowerCase();
  const matches = (d) =>
    !q ||
    [d.name, d.discordName, d.formerName, d.discordUserId, d.inheritedDiscordUserId, d.steamId]
      .some((v) => v && String(v).toLowerCase().includes(q));
  // The chips. Each one is a question the roster gets asked before a season
  // starts: who is in Tier 2, who has left, whose login and @mention will not
  // work (no Discord id), whose results will be matched by name (no Steam id).
  // An inherited Discord id counts as present, because login and mentions
  // already use it.
  const FLAG_TESTS = {
    inactive: (d) => !d.isActive,
    noDiscord: (d) => !d.discordUserId && !d.inheritedDiscordUserId,
    noSteam: (d) => !d.steamId,
    rule: hasReserveRule,
  };
  const passes = (d) =>
    matches(d) &&
    (tierFilter == null || d.tier === tierFilter || (tierFilter === 3 && d.division === 2)) &&
    [...flags].every((f) => FLAG_TESTS[f](d));
  const filtering = !!q || tierFilter != null || flags.size > 0;
  const countWith = (test) => allDrivers.filter(test).length;
  const toggleFlag = (f) =>
    setFlags((prev) => {
      const next = new Set(prev);
      if (next.has(f)) next.delete(f);
      else next.add(f);
      return next;
    });
  // The groups as shown: filtered to the hits while searching or filtering,
  // every team otherwise. `teamGroups` (unfiltered) stays what the transfer
  // dialog and the add-driver form read.
  const shownGroups = filtering
    ? teamGroups.map((t) => ({ ...t, drivers: t.drivers.filter(passes) })).filter((t) => t.drivers.length > 0)
    : teamGroups;
  const shownCount = shownGroups.reduce((n, t) => n + t.drivers.length, 0);
  const isOpen = (t) => (filtering ? true : openTeam === t.id);

  return (
    <div>
    {/* Every message of this tab, from wherever the click was: a roster line,
        the transfer dialog, the intake card (see TabNotice). */}
    <TabNotice msg={msg} error={error} onClose={() => { setMsg(null); setError(null); }} />
    {/* First the whole field, then the seat-by-seat corrections. A season being
        built asks "who is racing" before it asks anything else, and answering it
        by hand seventy times is the work this saves. The two ways in sit side
        by side, so the roster below can have the whole width to itself. */}
    <div className="mb-6 grid gap-6 lg:grid-cols-2">
    {season?.id && (
        <DriverIntake
          seasonId={season.id}
          seasonName={season.name}
          db={driverDb.entries}
          rosterNames={
            new Set((teams || []).flatMap((x) => x.drivers.map((d) => d.name.trim().toLowerCase())))
          }
          allSeries={driverDb.allSeries}
          onAllSeriesChange={driverDb.setAllSeries}
          onDone={(m) => { setMsg(m); setError(null); reload(); driverDb.reload(); }}
          onError={(m) => { setError(m); setMsg(null); }}
        />
    )}
      <form onSubmit={create} className="card space-y-4 p-5">
        <CardHead eyebrow="Drivers" title="Add driver" />
        <div className="grid grid-cols-2 gap-3">
          <input aria-label="Name" className="input" placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          <input aria-label="Discord name" className="input" placeholder="Discord name" value={form.discordName} onChange={(e) => setForm({ ...form, discordName: e.target.value })} />
        </div>
        <p className="text-xs leading-relaxed text-light">
          For race imports to auto-recognise a driver, make their <span className="font-semibold text-medium">Name</span>{" "}
          or <span className="font-semibold text-medium">Discord name</span> match their in-game name (as it
          appears in the results file) as closely as possible. (You can always pick the right driver by hand during import if the auto-match misses.)
        </p>
        <div className="grid grid-cols-2 gap-3">
          {/* Picking the team sets the tier to the team's (a Division 2 team
              gets Division 2, the Reserve pool Reserve), so the two cannot
              disagree by accident; the tier stays changeable afterwards. */}
          <select
            aria-label="Team"
            className="input"
            value={form.teamId}
            onChange={(e) => {
              const team = (teams || []).find((t) => t.id === e.target.value);
              setForm({ ...form, teamId: e.target.value, ...(team ? { tier: team.tier } : {}) });
            }}
            required
          >
            <option value="">Team…</option>
            {(teams || []).map((t) => (
              <option key={t.id} value={t.id}>
                {teamLabel(t)}
              </option>
            ))}
          </select>
          <select aria-label="Tier" className="input" value={form.tier} onChange={(e) => setForm({ ...form, tier: e.target.value })}>
            <option value={1}>Tier 1</option>
            <option value={2}>Tier 2</option>
            <option value={3}>Division 2</option>
            <option value={0}>Reserve</option>
          </select>
        </div>
        <button className="btn-primary w-full" disabled={busy}>
          {busy ? "Saving…" : "Create driver"}
        </button>
      </form>
    </div>

      {/* No height cap and no scrollbar of its own: a list inside a list was
          two scrollbars fighting over one thumb on a phone, and the Reserve
          pool alone is longer than the old cap. The page scrolls; the rows are
          short enough now that it does not have to scroll far. */}
      <div className="card p-5">
        <CardHead eyebrow="Roster" title={`Drivers by team (${allDrivers.length})`} />
        <div className="mb-3">
          <HelpNote label="What the columns mean">
            <p>
              The team dropdown moves a driver to another team (it opens the transfer dialog, where the round is
              picked); the tier one only corrects a mismatch. Everything else is behind the arrow at the end of the
              row, or a click on the Discord or Steam mark.
            </p>
            <p>
              <b>Discord</b> links the driver to their Discord account: it makes their website login connect
              instantly and lets the results post @mention them, even before their first login. (Discord: Settings →
              Advanced → Developer Mode, then right-click the user → Copy User ID.) <b>Steam</b> holds the id race
              imports match on. It normally fills itself, from the first race a driver runs or from them connecting
              Steam on their profile, so only touch it to correct a wrong one.
            </p>
          </HelpNote>
        </div>
        <SearchField
          className="mb-2"
          value={rosterQuery}
          onChange={setRosterQuery}
          label="Find a driver on the roster"
          placeholder={`Find a driver on the roster (${allDrivers.length}) — name, Discord or Steam id…`}
        />
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          {[
            [1, "Tier 1"],
            [2, "Tier 2"],
            ...(countWith((d) => d.tier === 3 || d.division === 2) ? [[3, "Division 2"]] : []),
            [0, "Reserve"],
          ].map(([tier, label]) => (
            <FilterChip
              key={tier}
              on={tierFilter === tier}
              count={countWith((d) => d.tier === tier || (tier === 3 && d.tier !== 3 && d.division === 2))}
              onClick={() => setTierFilter(tierFilter === tier ? null : tier)}
            >
              {label}
            </FilterChip>
          ))}
          <span className="mx-1 hidden h-4 w-px bg-border sm:inline-block" aria-hidden="true" />
          <FilterChip on={flags.has("inactive")} count={countWith(FLAG_TESTS.inactive)} onClick={() => toggleFlag("inactive")}>
            Inactive
          </FilterChip>
          <FilterChip
            on={flags.has("noDiscord")}
            count={countWith(FLAG_TESTS.noDiscord)}
            onClick={() => toggleFlag("noDiscord")}
            title="No Discord user ID, on this row or an earlier season's: their login does not connect by itself and the results post cannot @mention them"
          >
            No Discord ID
          </FilterChip>
          <FilterChip
            on={flags.has("noSteam")}
            count={countWith(FLAG_TESTS.noSteam)}
            onClick={() => toggleFlag("noSteam")}
            title="No Steam ID: race imports match this driver by name until one is on file"
          >
            No Steam ID
          </FilterChip>
          {countWith(FLAG_TESTS.rule) > 0 && (
            <FilterChip
              on={flags.has("rule")}
              count={countWith(FLAG_TESTS.rule)}
              onClick={() => toggleFlag("rule")}
              title="Reserves who can't take a Division 1 seat, or can't take over a seat at all"
            >
              Reserve rule
            </FilterChip>
          )}
          {filtering && (
            <button
              type="button"
              className="ml-1 text-xs font-semibold text-link hover:underline"
              onClick={() => { setRosterQuery(""); setTierFilter(null); setFlags(new Set()); }}
            >
              Show everyone
            </button>
          )}
        </div>
        {filtering && shownCount > 0 && (
          <p className="mb-2 font-mono text-[11px] font-bold uppercase tracking-wider text-light">
            {shownCount} of {allDrivers.length} drivers
          </p>
        )}
        <div className="divide-y divide-border border-y border-border">
          {filtering && shownGroups.length === 0 && (
            <p className="py-3 text-sm text-light">
              {q ? `Nobody on this season's roster matches "${rosterQuery.trim()}" with these filters.` : "Nobody on this season's roster fits these filters."}
            </p>
          )}
          {shownGroups.map((t) => (
            <div key={t.id}>
              {/* one compact row per team — click to open the roster + search */}
              <button
                type="button"
                onClick={() => !filtering && setOpenTeam(openTeam === t.id ? null : t.id)}
                aria-expanded={isOpen(t)}
                className="flex w-full items-center gap-2.5 py-2.5 text-left transition hover:bg-surface2/60"
              >
                <TeamLogo id={t.id} name={t.name} color={t.color} logoUrl={t.logoUrl} size={20} />
                <span className="font-display text-sm font-bold uppercase tracking-tight text-dark">{t.name}</span>
                <span className="text-xs text-light">{TIER_LABEL[t.tier]}</span>
                <span className="min-w-0 flex-1 truncate text-right text-xs text-faint">
                  {t.drivers.length === 0 ? "empty" : t.drivers.map((d) => d.name).join(", ")}
                </span>
                <span className="shrink-0 rounded-md bg-surface2 px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-medium">
                  {t.drivers.length}
                </span>
                <svg viewBox="0 0 24 24" className={`h-4 w-4 shrink-0 text-faint transition-transform ${isOpen(t) ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
              </button>
              {isOpen(t) && (
              <div className="pb-3">
              {/* Adding belongs to a team, not to a filtered view of it. */}
              {!filtering && (
              <DbSeatSearch
                team={t}
                db={driverDb.entries}
                allSeries={driverDb.allSeries}
                onAllSeriesChange={driverDb.setAllSeries}
                // Only REAL-team drivers are hidden from the search: someone
                // sitting in the Reserve pool stays findable, and picking them
                // MOVES their reserve row into the team (sign-ups kept).
                rosterNames={
                  new Set(
                    (teams || [])
                      .filter((x) => x.tier !== 0)
                      .flatMap((x) => x.drivers.map((d) => d.name.trim().toLowerCase()))
                  )
                }
                onAdded={(m) => { setMsg(m); setError(null); reload(); driverDb.reload(); }}
                onError={(m) => { setError(m); setMsg(null); }}
              />
              )}
              {t.drivers.length > 0 && (
                <label className="mt-1.5 flex cursor-pointer items-center gap-2 text-xs font-semibold text-medium">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={t.drivers.every((d) => selected.has(d.id))}
                    disabled={busy}
                    onChange={() => toggleTeam(t)}
                  />
                  {/* While filtering, this ticks the rows on screen and no others. */}
                  Select all {t.drivers.length} {filtering ? "shown " : ""}driver{t.drivers.length === 1 ? "" : "s"} of {t.name} for removal
                </label>
              )}
              <ul className="mt-1.5 divide-y divide-border border-t border-border">
                {t.drivers.length === 0 && <li className="py-2 text-xs text-light">No drivers yet. Add one with the search above.</li>}
                {t.drivers.map((d) => (
                  <RosterRow
                    key={d.id}
                    d={d}
                    teamGroups={teamGroups}
                    accounts={accounts}
                    busy={busy}
                    selected={selected.has(d.id)}
                    onSelect={() => toggleSelected(d.id)}
                    open={expanded === d.id}
                    onOpen={() => setExpanded(expanded === d.id ? null : d.id)}
                    onTransfer={(teamId) => setTransfer({ driver: d, teamId })}
                    onPatch={(patch) => patchDriver(d, patch)}
                    onRemove={() => removeDriver(d)}
                    seated={seatedDrivers}
                  />
                ))}
              </ul>
              </div>
              )}
            </div>
          ))}
        </div>
        {selected.size > 0 && (
          <div className="sticky bottom-3 mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-lg">
            <span className="text-sm font-semibold text-dark">
              {selected.size} driver{selected.size === 1 ? "" : "s"} selected
            </span>
            <button
              className="rounded-lg bg-rose-500/10 px-3 py-1.5 text-sm font-semibold text-rose-500 transition hover:bg-rose-500/20"
              disabled={busy}
              onClick={removeSelected}
            >
              Remove selected
            </button>
            <button
              className="transition text-sm font-semibold text-light hover:text-medium"
              disabled={busy}
              onClick={() => setSelected(new Set())}
            >
              Clear
            </button>
          </div>
        )}
      </div>

    <ReserveRules drivers={allDrivers} busy={busy} onSet={patchDriver} />

    <SafetyCarDrivers drivers={allDrivers} busy={busy} onSet={patchDriver} />

    {transfer && (
      <TransferDialog
        driver={transfer.driver}
        initialTeamId={transfer.teamId}
        teams={teamGroups}
        onClose={() => setTransfer(null)}
        onDone={(text) => { setTransfer(null); setMsg(text); reload(); driverDb.reload(); }}
      />
    )}
    </div>
  );
}

// A green tick or a grey cross for one of the two ids, in the row itself: the
// question the roster gets asked most ("who is still missing a Steam id?") is
// answered by reading down one column. Pressing it opens the row's drawer,
// where the id is edited.
function IdMark({ platform, state, title, onClick, open }) {
  const ok = state !== "missing";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      title={title}
      className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 font-mono text-[11px] font-bold transition hover:bg-surface2 ${
        state === "set" ? "text-ok" : state === "inherited" ? "text-ok/70" : "text-light"
      }`}
    >
      <SocialIcon name={platform} className="h-3.5 w-3.5" />
      <span aria-hidden="true">{ok ? "✓" : "✗"}</span>
      <span className="sr-only">{platform === "discord" ? "Discord ID" : "Steam ID"} {ok ? "set" : "missing"}</span>
    </button>
  );
}

// One driver of the roster, on one line: who, which team, which tier, whether
// the two ids are there, the racing number, and an arrow for the rest.
//
// Every row used to carry all of its controls at once — team, tier, role, four
// buttons and both id fields — which stacked to about 230px per driver and made
// the Reserve pool a scroll of several screens. The team and the tier stay in
// the row because they are what a roster is read for; the role, (de)activating,
// hiding, removing and the two ids fold out underneath, one row at a time.
function RosterRow({ d, teamGroups, accounts, busy, selected, onSelect, open, onOpen, onTransfer, onPatch, onRemove, seated = [] }) {
  const discordState = d.discordUserId ? "set" : d.inheritedDiscordUserId ? "inherited" : "missing";
  return (
    <li className={`py-1.5 text-sm ${open ? "bg-surface2/40" : ""}`}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <input
          type="checkbox"
          aria-label={`Select ${d.name} for bulk removal`}
          className="h-4 w-4 shrink-0 accent-primary"
          title="Select for bulk removal"
          checked={selected}
          disabled={busy}
          onChange={onSelect}
        />
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className={`truncate font-semibold ${d.isActive ? "text-dark" : "text-light line-through"}`}>{d.name}</span>
          {d.role === "safety" && <SafetyCarBadge compact />}
          {!d.isActive && d.hideFromStandings && (
            <span className="pill bg-surface2 text-light" title="Not shown in the public driver standings">hidden</span>
          )}
          {/* What this reserve may not do, readable without opening the row. */}
          {hasReserveRule(d) && d.reserveRule.div1 && (
            <span className="pill bg-amber-500/15 text-warn" title={reserveRuleText(d.reserveRule, seated).div1}>
              {d.reserveRule.div1 === "never" ? "no Div 1 seat" : "Div 1 as cover"}
            </span>
          )}
          {hasReserveRule(d) && d.reserveRule.noSubIn && (
            <span className="pill bg-amber-500/15 text-warn" title="Can't take over a seat on the Driver Market">no sub-in</span>
          )}
        </span>
        {/* On a phone the two dropdowns take a line of their own under the
            name; from sm up they sit in the row. */}
        <span className="order-last flex w-full gap-2 pl-6 sm:order-none sm:w-auto sm:pl-0">
          {/* A team change is a transfer, not a field edit: it takes the tier
              with it and asks first. The Reserve entry is the season's own
              pool, or a plain destination for a season that has never needed
              one. */}
          <select aria-label={`Team of ${d.name}`} className="input min-w-0 flex-1 py-1 text-xs sm:w-44 sm:flex-none" value={d.teamId} disabled={busy}
            title="Opens the transfer dialog: pick the round the change takes effect from. Rounds already driven keep their team unless you deliberately backdate the move."
            onChange={(e) => onTransfer(e.target.value)}>
            {teamGroups.map((o) => (
              <option key={o.id} value={o.id}>{teamLabel(o)}</option>
            ))}
            {!teamGroups.some((o) => o.tier === 0) && <option value="reserve">Reserve</option>}
          </select>
          <select aria-label={`Tier of ${d.name}`} className="input w-20 shrink-0 py-1 text-xs" value={d.tier} disabled={busy}
            title="Normally set by the team: moving a driver takes their tier with it. Only change it here to correct a mismatch."
            onChange={(e) => onPatch({ tier: Number(e.target.value) })}>
            <option value={1}>T1</option>
            <option value={2}>T2</option>
            <option value={3}>Div 2</option>
            <option value={0}>Res</option>
          </select>
        </span>
        <IdMark
          platform="discord"
          state={discordState}
          open={open}
          onClick={onOpen}
          title={
            discordState === "set"
              ? `Discord ID ${d.discordUserId}`
              : discordState === "inherited"
                ? `Discord ID ${d.inheritedDiscordUserId}, from an earlier season's row (login and @mentions already use it)`
                : "No Discord ID: login does not connect by itself and the results post cannot @mention them. Click to add one."
          }
        />
        <IdMark
          platform="steam"
          state={d.steamId ? "set" : "missing"}
          open={open}
          onClick={onOpen}
          title={d.steamId ? `Steam ID ${d.steamId}` : "No Steam ID yet: race imports match by name until the first race fills it in. Click to enter one."}
        />
        <span className="w-9 shrink-0 text-right font-mono text-xs tabular-nums text-light" title="Racing number (set by the driver on their profile)">
          {d.number != null ? `#${d.number}` : NO_VALUE}
        </span>
        <button
          type="button"
          onClick={onOpen}
          aria-expanded={open}
          aria-label={`More for ${d.name}`}
          title="Role, deactivate, remove, Discord and Steam IDs"
          className="shrink-0 rounded-md p-1 text-light transition hover:bg-surface2 hover:text-dark"
        >
          <svg viewBox="0 0 24 24" className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
        </button>
      </div>
      {open && (
        <div className="pop-in mt-2 space-y-2 pb-1.5 pl-6">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <select aria-label={`League role of ${d.name}`} className="input w-auto py-1 text-xs" value={d.role || ""} disabled={busy}
              title="Special league role: shown on the profile and turns the rating card into the Safety Car edition"
              onChange={(e) => onPatch({ role: e.target.value })}>
              <option value="">Driver</option>
              <option value="safety">Safety Car</option>
            </select>
            <button className="transition text-xs font-semibold text-link hover:underline" disabled={busy}
              onClick={() => onPatch({ isActive: !d.isActive })}>
              {d.isActive ? "Deactivate" : "Reactivate"}
            </button>
            {/* Only a deactivated driver can be removed from the public
                standings; reactivating brings them back automatically. */}
            {!d.isActive && (
              <button className="transition text-xs font-semibold text-link hover:underline" disabled={busy}
                title="Hidden drivers disappear from the public driver standings (everyone below moves up). Their race results and their team's points stay untouched."
                onClick={() => onPatch({ hideFromStandings: !d.hideFromStandings })}>
                {d.hideFromStandings ? "Show in standings" : "Hide from standings"}
              </button>
            )}
            <button className="transition text-xs font-semibold text-rose-500 hover:underline" disabled={busy}
              title="Removes this driver from THIS season only (their entries in other seasons stay). Blocked while they have race results; attendance answers and driver-market entries are listed for confirmation first."
              onClick={onRemove}>
              Remove
            </button>
          </div>
          {d.tier === 0 && <ReserveRuleEditor d={d} seated={seated} busy={busy} onPatch={onPatch} />}
          <DriverDiscordId d={d} busy={busy} accounts={accounts}
            onSave={(v) => onPatch({ discordUserId: v })} />
          <DriverSteamId d={d} busy={busy}
            onSave={(v) => onPatch({ steamId: v })} />
        </div>
      )}
    </li>
  );
}

// Which seats a reserve may take over (lib/reserveRules.js on the server). Only
// a reserve has a rule that counts: a driver with a seat of their own has no
// business on the Driver Market's other side.
const hasReserveRule = (d) => d.tier === 0 && !!d.reserveRule && (!!d.reserveRule.div1 || !!d.reserveRule.noSubIn);

// "13bot, Siggsta, Timmis or Takoda"
function orNames(names) {
  if (names.length <= 1) return names[0] || "";
  return `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
}

// A rule in words, one sentence per half. `drivers` is where the names of a
// "cover" list come from.
function reserveRuleText(rule, drivers) {
  const nameOf = new Map(drivers.map((x) => [x.id, x.name]));
  const names = (rule?.cover || []).map((id) => nameOf.get(id)).filter(Boolean);
  return {
    div1:
      rule?.div1 === "never"
        ? "No Division 1 seat"
        : rule?.div1 === "cover"
          ? names.length
            ? `A Division 1 seat only when ${orNames(names)} is out`
            : "A Division 1 seat only as cover, with nobody picked yet: none at all"
          : null,
    subIn: rule?.noSubIn ? "Can't take over any seat" : null,
  };
}

// The rule of one reserve, in the drawer under their roster row.
//
// A reserve gets into a race by taking over a seat on the Driver Market, in
// Division 1 or Division 2. Two separate things here,
// because the league asked for both: whether they may take a Division 1 seat
// (never, or only for a round one of the named drivers is missing from), and
// whether they may take over a seat at all. Saved the moment it is changed,
// like everything else in the drawer.
function ReserveRuleEditor({ d, seated, busy, onPatch }) {
  const rule = d.reserveRule || { div1: null, cover: [], noSubIn: false };
  const cover = rule.cover || [];
  const nameOf = new Map(seated.map((x) => [x.id, x]));
  const save = (patch) => onPatch({ reserveRule: patch });
  return (
    <div className="space-y-2 rounded-lg border border-border bg-card p-2.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-2 text-xs font-semibold text-medium">
          Division 1 seats
          <select
            aria-label={`Division 1 seats for ${d.name}`}
            className="input w-auto py-1 text-xs"
            value={rule.div1 || ""}
            disabled={busy}
            title="Whether this reserve can put their hand up for a Division 1 seat on the Driver Market. Division 2 seats are not affected. In a season with one division every seat is a Division 1 seat."
            onChange={(e) => save({ div1: e.target.value })}
          >
            <option value="">Can take one</option>
            <option value="never">Can't take one</option>
            <option value="cover">Only when one of these is out…</option>
          </select>
        </label>
        <label
          className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-medium"
          title="Unticked: this reserve can't put their hand up for any seat on the Driver Market, in either division. You can still give them a seat yourself in the Driver Market tab."
        >
          <input
            type="checkbox"
            className="h-4 w-4 accent-primary"
            checked={!rule.noSubIn}
            disabled={busy}
            onChange={(e) => save({ noSubIn: !e.target.checked })}
          />
          Can sub in
        </label>
      </div>
      {rule.div1 === "cover" && (
        <div className="flex flex-wrap items-center gap-1.5">
          {cover.length === 0 && (
            <span className="text-xs text-warn">Nobody picked yet, so {d.name} can't take any Division 1 seat. Add who they cover for:</span>
          )}
          {cover.map((id) => (
            <span key={id} className="pill inline-flex items-center gap-1 bg-surface2 text-medium">
              {nameOf.get(id)?.name || id}
              <button
                type="button"
                aria-label={`Take ${nameOf.get(id)?.name || id} off the list`}
                className="font-bold text-light transition hover:text-rose-500"
                disabled={busy}
                onClick={() => save({ cover: cover.filter((x) => x !== id) })}
              >
                ×
              </button>
            </span>
          ))}
          <select
            aria-label={`Add a driver ${d.name} covers for`}
            className="input w-auto py-1 text-xs"
            value=""
            disabled={busy}
            onChange={(e) => e.target.value && save({ cover: [...cover, e.target.value] })}
          >
            <option value="">Add a driver…</option>
            {seated
              .filter((x) => !cover.includes(x.id))
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} · {x.teamLabel}
                </option>
              ))}
          </select>
        </div>
      )}
      <p className="text-[11px] leading-relaxed text-light">
        {rule.div1 === "cover"
          ? "Out means they said no to the round, or their seat is on the Driver Market for it. "
          : ""}
        A seat they already have stays theirs.
      </p>
    </div>
  );
}

// Who has a rule, and the one switch that is not on a driver's row: what a new
// driver starts with.
//
// The rules themselves are set in the roster, in the reserve's own row. That is
// the right place to set one and a poor place to answer "who can't get into
// Division 1 right now", with a Reserve pool of over a hundred. So the answer
// gets a list of its own, the way the safety car drivers have one. Same field,
// same endpoint.
function ReserveRules({ drivers, busy, onSet }) {
  const ruled = drivers.filter(hasReserveRule).sort((a, b) => a.name.localeCompare(b.name));
  const { data: newRule, reload } = useApi(useCallback(() => api.newDriverRule(), []));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  async function setNew(noDiv1) {
    setSaving(true); setError(null);
    try { await api.setNewDriverRule(noDiv1); reload(); }
    catch (err) { setError(err.message); } finally { setSaving(false); }
  }

  return (
    <div className="card mt-6 space-y-4 p-5">
      <CardHead eyebrow="Drivers" title="Reserve rules" />
      <p className="text-xs leading-relaxed text-light">
        In a season with Division 2, a reserve can&rsquo;t sign up for a round. They get in by taking over a seat
        on the Driver Market, in Division 1 or Division 2. This is who can&rsquo;t take a Division 1 seat, and who
        can&rsquo;t take over a seat at all. Set it in the roster above: open a reserve&rsquo;s row with the arrow
        at its end. A rule only stops what the driver does themselves. You can still put them in a seat by hand.
      </p>

      <label className="flex cursor-pointer items-start gap-2.5 text-sm text-dark">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 accent-primary"
          checked={!!newRule?.noDiv1}
          disabled={saving || !newRule}
          onChange={(e) => setNew(e.target.checked)}
        />
        <span>
          <span className="font-semibold">New drivers can&rsquo;t take a Division 1 seat</span>
          <span className="mt-0.5 block text-xs leading-relaxed text-light">
            Somebody who signs themselves up is put on the reserve list and starts with this rule, in a season that
            runs Division 2. They can take Division 2 seats. Lift the rule in their row when they are ready for
            Division 1. Drivers who are already on the list keep what they have.
          </span>
        </span>
      </label>
      {error && <ErrorBox message={error} />}

      {ruled.length === 0 ? (
        <p className="text-sm text-light">No reserve has a rule this season.</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {ruled.map((d) => {
            const text = reserveRuleText(d.reserveRule, drivers);
            return (
              <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                <span className="w-40 min-w-0 truncate font-semibold text-dark">{d.name}</span>
                <span className="min-w-0 flex-1 text-xs text-medium">{[text.div1, text.subIn].filter(Boolean).join(" · ")}</span>
                <button
                  className="transition text-xs font-semibold text-link hover:underline"
                  disabled={busy}
                  onClick={() => onSet(d, { reserveRule: { div1: "", noSubIn: false } })}
                >
                  Lift
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// Who drives the safety car. The switch itself is the role dropdown in the
// roster above, which is fine once you know it exists and impossible to find if
// you don't — so the answer to "who is marked?" gets a place of its own, with
// both directions of the change in it.
//
// It writes the same field through the same endpoint; nothing here is a second
// source of truth. The mark rides on the SEASON row, so it follows whichever
// season the admin bar is editing, and it shows up on that driver's profile, in
// a race classification and on the live board.
function SafetyCarDrivers({ drivers, busy, onSet }) {
  const [pick, setPick] = useState("");
  const marked = drivers.filter((d) => d.role === "safety");
  const rest = drivers
    .filter((d) => d.role !== "safety")
    .sort((a, b) => a.name.localeCompare(b.name));

  function add() {
    const d = drivers.find((x) => x.id === pick);
    if (!d) return;
    setPick("");
    onSet(d, { role: "safety" });
  }

  return (
    <div className="card mt-6 space-y-4 p-5">
      <CardHead eyebrow="Drivers" title="Safety car drivers" />
      <p className="text-xs leading-relaxed text-light">
        Marked drivers carry a Safety Car badge on their profile, in race results and on the live timing board, and
        their rating card switches to the Safety Car edition. It changes nothing about points or classifications, and
        a marked driver can still race normally.
      </p>

      {marked.length === 0 ? (
        <p className="text-sm text-light">Nobody is marked as a safety car driver this season.</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {marked.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
              <SafetyCarBadge compact />
              <span className="min-w-0 flex-1 truncate font-semibold text-dark">{d.name}</span>
              <span className="text-xs text-light">{d.teamLabel}</span>
              <button
                className="transition text-xs font-semibold text-link hover:underline"
                disabled={busy}
                onClick={() => onSet(d, { role: "" })}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label="Driver to mark as a safety car driver"
          className="input w-auto min-w-[14rem] py-1.5 text-sm"
          value={pick}
          disabled={busy}
          onChange={(e) => setPick(e.target.value)}
        >
          <option value="">Add a driver…</option>
          {rest.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name} · {d.teamLabel}
            </option>
          ))}
        </select>
        <button className="btn-secondary py-1.5 text-sm" disabled={busy || !pick} onClick={add}>
          Mark as safety car driver
        </button>
      </div>
    </div>
  );
}

// Per-driver Discord user id (the long number). Login connects the member by
// this exact id, and the Discord results post pings <@id> — so filling it in
// for drivers who never signed in gives them a working login AND real
// mentions. Full width on its own line, in the drawer under the roster row.
// `accounts` (discordId -> login account) verifies entries on the spot: an id
// that matches a known login shows WHOSE login it is, so a typo in a
// hand-entered id is visible immediately instead of failing silently later.
function DriverDiscordId({ d, busy, accounts, onSave }) {
  const [val, setVal] = useState(d.discordUserId || "");
  useEffect(() => setVal(d.discordUserId || ""), [d.discordUserId]);
  const dirty = val.trim() !== (d.discordUserId || "");
  const acct = val.trim() ? accounts?.get(val.trim()) : null;
  // The person's ID inherited from a linked season row: login and mentions
  // already use it, so "not set" would be misleading — show where it lives.
  const inherited = !d.discordUserId && !!d.inheritedDiscordUserId;
  return (
    <span className="flex w-full flex-wrap items-center gap-2">
      {/* Both id fields sit on their own row and look identical, so each one
          keeps a label that stays put once a value is typed (a placeholder
          would be gone exactly then). */}
      <span className="inline-flex w-24 shrink-0 items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-light">
        <SocialIcon name="discord" className="h-3 w-3" />
        Discord
      </span>
      <input
        aria-label={`Discord user ID for ${d.name}`}
        className="input w-52 py-1 font-mono text-xs"
        placeholder={inherited ? `${d.inheritedDiscordUserId} (inherited)` : "Discord user ID (not set)"}
        title="The 17-20 digit Discord user ID. In Discord: Settings → Advanced → Developer Mode on, then right-click the user → Copy User ID. Used to link their login and to @mention them in results posts."
        value={val}
        onChange={(e) => setVal(e.target.value.trim())}
      />
      {acct && (
        <span
          className="font-mono text-[10px] font-bold text-ok"
          title={`This ID belongs to the login of ${acct.displayName || acct.username}`}
        >
          = @{acct.username}
        </span>
      )}
      {inherited && !val.trim() && (
        <span
          className="font-mono text-[10px] font-bold text-ok"
          title="The ID is stored on one of this person's earlier season rows and works here too (login, @mentions). Saving it in this field moves it onto this season's row."
        >
          ✓ linked via earlier season
        </span>
      )}
      {val.trim() && !acct && !dirty && (
        <span
          className="font-mono text-[10px] text-light"
          title="Nobody with this ID has logged in yet. Fine for someone who never signed in; if they HAVE logged in before, double-check the digits."
        >
          no login seen yet
        </span>
      )}
      {dirty && (
        <>
          <button className="transition text-xs font-semibold text-link hover:underline" disabled={busy}
            onClick={() => onSave(val.trim())}>
            Save
          </button>
          <button className="transition text-xs font-semibold text-light hover:underline" disabled={busy}
            onClick={() => setVal(d.discordUserId || "")}>
            Cancel
          </button>
        </>
      )}
    </span>
  );
}

// Per-driver Steam ID (SteamID64), the id race results are matched on.
// Normally it fills itself: the result import captures it from the AC file the
// first time this person races, and a member who linked their Steam account on
// their profile brings it with them. This field exists for the case that used
// to be a dead end: a WRONG id. The import only ever writes into an empty
// field, so a wrong one blocked automatic capture for good and produced a
// "Steam ID conflict" note after every race.
function DriverSteamId({ d, busy, onSave }) {
  const [val, setVal] = useState(d.steamId || "");
  useEffect(() => setVal(d.steamId || ""), [d.steamId]);
  const dirty = val.trim() !== (d.steamId || "");
  // The same rule the server enforces: 17 digits AND inside the band Steam uses
  // for personal accounts. Checking it here means the warning shows while
  // typing instead of after a rejected save.
  const shaped = isSteamId64(val.trim());
  return (
    <span className="flex w-full flex-wrap items-center gap-2">
      <span className="inline-flex w-24 shrink-0 items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-light">
        <SocialIcon name="steam" className="h-3 w-3" />
        Steam
      </span>
      <input
        aria-label={`Steam ID for ${d.name}`}
        className="input w-52 py-1 font-mono text-xs"
        placeholder="Steam ID (not set)"
        title="The 17-digit SteamID64 the race import matches on (steamcommunity.com/profiles/7656...). Usually captured automatically from the first race, or brought along when the member links their Steam account on their profile. Only fill this in to correct a wrong one."
        value={val}
        onChange={(e) => setVal(e.target.value.trim())}
      />
      {val.trim() && !shaped && (
        <span className="font-mono text-[10px] font-bold text-warn" title="A SteamID64 is exactly 17 digits and starts with 7656. A Discord ID looks similar but is not the same thing.">
          does not look like a Steam ID
        </span>
      )}
      {val.trim() && shaped && !dirty && (
        <a
          className="transition font-mono text-[10px] text-light hover:text-link hover:underline"
          href={`https://steamcommunity.com/profiles/${val.trim()}`}
          target="_blank"
          rel="noreferrer noopener"
          title="Open this Steam profile in a new tab to check who it is"
        >
          open profile
        </a>
      )}
      {dirty && (
        <>
          <button className="transition text-xs font-semibold text-link hover:underline" disabled={busy}
            onClick={() => onSave(val.trim())}>
            Save
          </button>
          <button className="transition text-xs font-semibold text-light hover:underline" disabled={busy}
            onClick={() => setVal(d.steamId || "")}>
            Cancel
          </button>
        </>
      )}
    </span>
  );
}

// The main-card photo of ONE round: the picture behind the Home hero while
// this round is the latest one. Without it the hero keeps the season's photo,
// which is also where "Reset" puts it back. Uploading happens on the spot, not
// on Save — same as the season photo in the Seasons tab.
//
// Offered for upcoming rounds too, on purpose: an admin can have Spa's picture
// waiting, and it appears by itself the moment Spa's results are imported.
function RaceHero({ race, onSaved, onError, onChanged }) {
  const ask = useAsk();
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const label = race.number != null ? `Round ${race.number} · ${race.track}` : race.track;

  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = ""; // so re-picking the same file still fires onChange
    if (!file) return;
    setBusy(true);
    try {
      await api.uploadRaceHero(race.id, file);
      onSaved(`Main-card photo updated for ${label}.`);
      onChanged();
    } catch (err) { onError(err.message); } finally { setBusy(false); }
  }

  async function clear() {
    if (
      !(await ask({
        title: `Remove the photo for ${label}?`,
        body: "The main card falls back to the season's photo.",
        danger: true,
        confirmLabel: "Remove photo",
      }))
    )
      return;
    setBusy(true);
    try {
      await api.clearRaceHero(race.id);
      onSaved(`Main-card photo reset for ${label}.`);
      onChanged();
    } catch (err) { onError(err.message); } finally { setBusy(false); }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="font-semibold text-light">Main-card photo</span>
      {race.heroImageUrl && (
        <img
          src={race.heroImageUrl}
          alt=""
          className="h-10 w-20 rounded object-cover ring-1 ring-border"
        />
      )}
      <input
        aria-label={`Main-card photo for ${label}`}
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={pick}
      />
      <button type="button" className="btn-secondary px-3 py-1 text-xs" disabled={busy}
        onClick={() => fileRef.current?.click()}>
        {race.heroImageUrl ? "Replace" : "Upload"}
      </button>
      {race.heroImageUrl && (
        <button type="button" className="font-semibold text-light transition hover:text-rose-500" disabled={busy}
          onClick={clear}>
          Reset to season photo
        </button>
      )}
      <span className="text-light" title="Shown on the home page's main card while this round is the latest one, cropped to fill the panel">
        Shown while this round is the latest result · wide landscape, at least 1920×800px
      </span>
    </div>
  );
}

// --- ADD SEVERAL ROUNDS ------------------------------------------------------
// A season's calendar in one go: N championship rounds a week apart, numbered
// on from the first, tracks optional (utils/roundBatch.js works out the plan).
// Created one after another through the same route as the single form, and a
// round that fails (its number is taken, say) is reported on its own line
// without stopping the ones after it.
function AddSeveralRounds({ races, seasonId, onCreated }) {
  const [count, setCount] = useState("4");
  const [first, setFirst] = useState(""); // datetime-local value
  const [firstNumber, setFirstNumber] = useState(""); // "" = the next free one
  const [tracks, setTracks] = useState([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [outcome, setOutcome] = useState(null); // [{ number, track, ok, error }]

  const nextFree = nextFreeRoundNumber(races);
  const startNumber = firstNumber === "" ? nextFree : Number(firstNumber);
  const plan = planRounds({ count, firstDate: first ? new Date(first) : null, firstNumber: startNumber, tracks });
  const trackNames = knownTrackNames(races, Object.keys(CIRCUITS));

  const setTrack = (i, value) =>
    setTracks((t) => {
      const next = [...t];
      next[i] = value;
      return next;
    });
  // A list pasted into one field (a calendar copied out of Discord) fills the
  // fields below it, one line each, instead of landing as one long name.
  function pasteTracks(i, e) {
    const lines = e.clipboardData.getData("text").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) return;
    e.preventDefault();
    setTracks((t) => {
      const next = [...t];
      lines.forEach((l, k) => {
        next[i + k] = l;
      });
      return next;
    });
    if (i + lines.length > Number(count || 0)) setCount(String(Math.min(BATCH_MAX, i + lines.length)));
  }

  async function createAll(e) {
    e.preventDefault();
    const bad = planProblem({ count, firstNumber: startNumber });
    setProblem(bad);
    if (bad) return;
    setBusy(true);
    setOutcome([]);
    const done = [];
    for (const r of plan) {
      try {
        await api.createEvent({
          number: r.number,
          track: r.track,
          date: r.date,
          type: "CHAMPIONSHIP",
          seasonId,
          raceFormat: "SINGLE",
        });
        done.push({ ...r, ok: true });
      } catch (err) {
        done.push({ ...r, ok: false, error: err.message });
      }
      setOutcome([...done]);
    }
    setBusy(false);
    if (done.every((r) => r.ok)) {
      setTracks([]);
      setFirstNumber("");
      setFirst("");
    }
    onCreated();
  }

  const failed = outcome?.filter((r) => !r.ok) || [];
  return (
    <form onSubmit={createAll} className="card space-y-3 p-5">
      <CardHead eyebrow="Schedule" title="Add several rounds" />
      <p className="text-sm text-light">
        Championship rounds a week apart, from the first date on. Leave a track empty and the round is created as
        “{TRACK_TBA}”, to rename in its editor once it is known.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Field label={`Rounds (1–${BATCH_MAX})`} tone="plain">
          <input aria-label="How many rounds" className="input" type="number" min="1" max={BATCH_MAX} value={count}
            onChange={(e) => setCount(e.target.value)} />
        </Field>
        <Field label="First round #" tone="plain">
          <input aria-label="First round number" className="input" type="number" min="1" placeholder={String(nextFree)}
            value={firstNumber} onChange={(e) => setFirstNumber(e.target.value)} />
        </Field>
        <Field className="col-span-2" label="First date & time" tone="plain">
          <input aria-label="First date & time" className="input" type="datetime-local" value={first}
            onChange={(e) => setFirst(e.target.value)} />
        </Field>
      </div>
      <p className="text-xs text-light">
        Repeats every {REPEAT_DAYS} days at the same time.{!first && " Without a first date the rounds are created undated."}
      </p>

      {plan.length > 0 && (
        <div>
          <div className="mb-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-medium">
            What will be created
          </div>
          <datalist id="batch-round-tracks">
            {trackNames.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
          <ol className="divide-y divide-border rounded-lg border border-border">
            {plan.map((r, i) => (
              <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 text-sm">
                <span className="w-10 shrink-0 font-mono text-xs font-bold tabular-nums text-dark">R{r.number ?? "?"}</span>
                <span className="flex-1 sm:w-44 sm:flex-none text-xs text-light">
                  {r.date ? `${fmtRaceDate(r.date)} · ${fmtRaceTime(r.date)}` : "No date"}
                </span>
                <input
                  aria-label={`Track of round ${r.number ?? i + 1}`}
                  className="input w-full min-w-0 py-1 text-sm sm:w-auto sm:flex-1"
                  list="batch-round-tracks"
                  placeholder={TRACK_TBA}
                  value={tracks[i] || ""}
                  onChange={(e) => setTrack(i, e.target.value)}
                  onPaste={(e) => pasteTracks(i, e)}
                />
              </li>
            ))}
          </ol>
        </div>
      )}

      {problem && <Notice kind="error">{problem}</Notice>}
      {outcome && outcome.length > 0 && (
        <div className="space-y-1">
          {outcome.map((r) => (
            <p key={`${r.number}-${r.date}`} className={`text-xs ${r.ok ? "text-ok" : "font-semibold text-bad"}`}>
              R{r.number} · {r.track}: {r.ok ? "created" : r.error}
            </p>
          ))}
          {!busy && failed.length > 0 && (
            <p className="text-xs text-light">
              {outcome.length - failed.length} of {outcome.length} created. The others were left out; fix their
              numbers and add them again.
            </p>
          )}
        </div>
      )}
      <button className="btn-primary w-full" disabled={busy || plan.length === 0}>
        {busy ? `Creating ${Math.min(plan.length, (outcome?.length || 0) + 1)} of ${plan.length}…` : `Create ${plan.length} round${plan.length === 1 ? "" : "s"}`}
      </button>
    </form>
  );
}

// --- DISCORD & EVENTS ------------------------------------------------------
function DiscordEvents({ onJump }) {
  const ask = useAsk();
  const { current } = useSeason();
  const { current: series } = useSeries();
  const isEvent = series?.kind === "event";
  // Only whether announcements can go out: the webhook itself is set up with
  // the other Discord connections, under System → Discord.
  const { data: hook } = useApi(useCallback(() => api.getWebhook(), []));
  const { data: races, reload: reloadRaces } = useApi(useCallback(() => api.races(), []));
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // How races are added: a whole run of rounds at once (what an empty season
  // needs) or one race or event. null = the default for the season as it is.
  const [addMode, setAddMode] = useState(null);
  // The rarely used fields of a single race (own points table, announcement
  // text) stay folded until asked for.
  const [moreOptions, setMoreOptions] = useState(false);
  const [event, setEvent] = useState({
    number: "", track: "", date: "", type: "CHAMPIONSHIP",
    qualiMinutes: "", qualiT2Minutes: "", qualiT1Minutes: "", raceFormat: "SINGLE", sprintLaps: "", raceLaps: "", pointsTable: "", carClasses: "", info: "",
  });

  async function createEvent(e) {
    e.preventDefault();
    setBusy(true); setError(null); setMsg(null);
    const isChamp = event.type === "CHAMPIONSHIP";
    try {
      const eventPoints = parsePointsInput(event.pointsTable);
      if (!eventPoints.ok) throw new Error(eventPoints.error);
      await api.createEvent({
        number: isChamp ? Number(event.number) : null,
        track: event.track,
        date: fromLocalInput(event.date),
        type: event.type,
        seasonId: current?.id,
        ...qualiPayload(event),
        raceFormat: event.raceFormat,
        sprintLaps: event.raceFormat === "SPRINT_FEATURE" ? event.sprintLaps || null : null,
        raceLaps: event.raceLaps || null,
        pointsTable: eventPoints.value,
        carClasses: event.carClasses.trim() || null,
        info: event.info || null,
      });
      setMsg(
        event.type === "SPECIAL"
          ? `Special event "${event.track}" created.`
          : event.type === "TRAINING"
            ? `Training session "${event.track}" created.`
            : `Round ${event.number} created.`
      );
      setEvent({
        number: "", track: "", date: "", type: "CHAMPIONSHIP",
        qualiMinutes: "", qualiT2Minutes: "", qualiT1Minutes: "", raceFormat: "SINGLE", sprintLaps: "", raceLaps: "", pointsTable: "", carClasses: "", info: "",
      });
      reloadRaces();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  // The calendar in date order, which is how a season is read: the special
  // events used to sit on top of round 1 because they have no number, and a
  // round moved to another week stayed where its number put it. Undated
  // entries go last, in round order.
  // Championship rounds already in: decides which way of adding opens first.
  const hasRounds = (races || []).some((r) => r.number != null && !r.isSpecialEvent);
  const mode = addMode ?? (hasRounds ? "one" : "many");
  const calendar = [...(races || [])].sort((a, b) => {
    const ta = a.date ? Date.parse(a.date) : NaN;
    const tb = b.date ? Date.parse(b.date) : NaN;
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
    if (Number.isFinite(ta) !== Number.isFinite(tb)) return Number.isFinite(ta) ? -1 : 1;
    return (a.number ?? 999) - (b.number ?? 999);
  });
  // Posting needs the events webhook; without it the button would only answer
  // with an error, so it says why up front instead.
  const canPost = !!hook?.configured;
  // Anything that changes the calendar can settle (or create) a To do line:
  // a round moved to next week is no longer overdue.
  const calendarChanged = () => {
    reloadRaces();
    window.dispatchEvent(new Event(TODO_CHANGED_EVENT));
  };

  async function deleteRace(id) {
    if (
      !(await ask({
        title: "Delete this race?",
        body: "Only works if it has no stored results.",
        danger: true,
        confirmLabel: "Delete race",
      }))
    )
      return;
    setBusy(true); setError(null); setMsg(null);
    try { await api.deleteEvent(id); setMsg("Race deleted."); calendarChanged(); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  // Inline per-race editor: every schedule detail of a round is editable here,
  // before and after it ran. Saving also refreshes an already-announced
  // Discord post (the backend re-syncs the message automatically).
  const [editingId, setEditingId] = useState(null);
  const [edit, setEdit] = useState(null);

  function startEdit(r) {
    setEditingId(r.id);
    setEdit({
      track: r.track || "",
      date: toLocalInput(r.date),
      type: r.type || (r.isSpecialEvent ? "SPECIAL" : "CHAMPIONSHIP"),
      number: r.number ?? "",
      hasResults: (r.resultCount || 0) > 0,
      qualiMinutes: r.qualiMinutes ?? "",
      qualiT2Minutes: r.qualiT2Minutes ?? "",
      qualiT1Minutes: r.qualiT1Minutes ?? "",
      raceFormat: r.raceFormat || "SINGLE",
      sprintLaps: r.sprintLaps ?? "",
      raceLaps: r.raceLaps ?? "",
      pointsTable: Array.isArray(r.pointsTable) ? r.pointsTable.join(", ") : "",
      carClasses: Array.isArray(r.carClasses) ? r.carClasses.join(", ") : "",
      info: r.info || "",
      liveryClosesAt: toLocalInput(r.liveryClosesAt),
    });
  }

  async function saveEdit() {
    setBusy(true); setError(null); setMsg(null);
    try {
      const editPoints = parsePointsInput(edit.pointsTable);
      if (!editPoints.ok) throw new Error(editPoints.error);
      await api.updateEvent(editingId, {
        track: edit.track,
        date: fromLocalInput(edit.date),
        type: edit.type,
        number: edit.type === "CHAMPIONSHIP" && edit.number !== "" ? Number(edit.number) : undefined,
        ...qualiPayload(edit),
        raceFormat: edit.raceFormat,
        sprintLaps: edit.raceFormat === "SPRINT_FEATURE" && edit.sprintLaps !== "" ? edit.sprintLaps : null,
        raceLaps: edit.raceLaps === "" ? null : edit.raceLaps,
        pointsTable: editPoints.value,
        carClasses: (edit.carClasses || "").trim() || null,
        info: edit.info || null,
        // Only a special event's race has liveries; elsewhere leave it alone.
        ...(isEvent && edit.type === "CHAMPIONSHIP" ? { liveryClosesAt: fromLocalInput(edit.liveryClosesAt) } : {}),
      });
      setMsg("Race saved. An already-announced Discord post updates itself.");
      setEditingId(null);
      calendarChanged();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function announce(id) {
    setBusy(true); setError(null); setMsg(null);
    try {
      await api.announceEvent(id);
      setMsg("Event posted/updated in Discord.");
      reloadRaces(); // the "Announced" mark
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  return (
    <div className="space-y-5">
      {error && <Notice kind="error">{error}</Notice>}
      {msg && <Notice kind="success">{msg}</Notice>}
    <div className="grid items-start gap-6 lg:grid-cols-2">
      {/* Create event + announce */}
      <div className="contents">
        {/* The two ways to add to the calendar share the left column, so the
            second does not start below the (long) calendar on the right. */}
        <div className={`space-y-3 ${hasRounds ? "order-2 lg:order-none" : ""}`}>
        {/* One card, two ways in: an empty season gets its calendar in one
            go; a race added later is the other tab. */}
        <SlidingTabs
          items={[
            { key: "many", label: "Several rounds" },
            { key: "one", label: "One race or event" },
          ]}
          value={mode}
          onChange={setAddMode}
          btnClassName="px-3.5 py-1.5 text-sm"
        />
        {mode === "one" && (
        <form onSubmit={createEvent} className="card space-y-3 p-5">
          <CardHead eyebrow="Schedule" title="Add one race or event" />
          <Field label="Type" tone="plain">
            <select className="input" value={event.type}
              onChange={(e) => setEvent({ ...event, type: e.target.value })}>
              <option value="CHAMPIONSHIP">Championship round (scored, has a round number)</option>
              <option value="TRAINING">Training / session (not scored, RSVP works)</option>
              <option value="SPECIAL">
                {isEvent ? "Announcement only (not scored, no sign-up)" : "Special event (not scored, announcement only)"}
              </option>
            </select>
          </Field>
          {/* "Special event" as a race type is an announcement without a
              sign-up. A special event SERIES races a championship round:
              only that gets the sign-up, the countdown and a result. */}
          {isEvent && event.type !== "CHAMPIONSHIP" && (
            <Notice kind="warn">
              For {series.name}&apos;s race itself pick <strong>Championship round</strong> (round 1): only that one gets the
              sign-up, the countdown on the event page and a result.
            </Notice>
          )}
          <div className="grid grid-cols-2 gap-3">
            {event.type === "CHAMPIONSHIP" && (
              <input aria-label="Round number" className="input" type="number" placeholder="Round #" value={event.number}
                onChange={(e) => setEvent({ ...event, number: e.target.value })} required />
            )}
            <input aria-label="Track" className={`input ${event.type !== "CHAMPIONSHIP" ? "col-span-2" : ""}`} placeholder="Track" value={event.track}
              onChange={(e) => setEvent({ ...event, track: e.target.value })} required />
          </div>
          <input aria-label="Date & time" className="input" type="datetime-local" value={event.date}
            onChange={(e) => setEvent({ ...event, date: e.target.value })} />
          {/* The field is in this computer's time zone, and summer time may
              differ between today and race day: the start in UTC, spelled out. */}
          {fromLocalInput(event.date) && (
            <div className="-mt-1 text-xs text-light">
              Your time zone. In UTC that is{" "}
              <span className="font-semibold text-medium">
                {new Date(fromLocalInput(event.date)).toLocaleString("en-GB", {
                  weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC",
                })}{" "}
                UTC
              </span>
            </div>
          )}
          {/* session format + free text: all optional, shown in the Discord
              announcement and on the site's upcoming-race panels */}
          <Field label="Race day" tone="plain">
            <select className="input" value={event.raceFormat}
              onChange={(e) =>
                setEvent({ ...event, raceFormat: e.target.value, sprintLaps: e.target.value === "SINGLE" ? "" : event.sprintLaps })}>
              <option value="SINGLE">One race</option>
              <option value="SPRINT_FEATURE">Feature + sprint race</option>
            </select>
          </Field>
          {/* Labelled rather than placeholder-only: a sprint day puts three bare
              numbers in a row, and "15 12 20" says nothing once they're typed. */}
          <div className={`grid gap-3 ${event.raceFormat === "SPRINT_FEATURE" ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2"}`}>
            <QualiInput placeholder="e.g. 15" value={event} onChange={(patch) => setEvent({ ...event, ...patch })} />
            <Field label={event.raceFormat === "SPRINT_FEATURE" ? "Feature laps" : "Race laps"} tone="plain">
              <input
                aria-label={event.raceFormat === "SPRINT_FEATURE" ? "Feature race laps" : "Race laps"}
                className="input" type="number" min="1" placeholder="e.g. 20"
                value={event.raceLaps}
                onChange={(e) => setEvent({ ...event, raceLaps: e.target.value })} />
            </Field>
            {event.raceFormat === "SPRINT_FEATURE" && (
              <Field label="Sprint laps" tone="plain">
                <input aria-label="Sprint laps" className="input" type="number" min="1" placeholder="e.g. 12" value={event.sprintLaps}
                  onChange={(e) => setEvent({ ...event, sprintLaps: e.target.value })} />
              </Field>
            )}
          </div>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-medium hover:text-dark"
            onClick={() => setMoreOptions((v) => !v)}
            aria-expanded={moreOptions}
          >
            {moreOptions ? (
              <ChevronUp className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            )}
            More options: own points table, car classes, text for the announcement
          </button>
          {moreOptions && (
            <>
              {event.type === "CHAMPIONSHIP" && (
                <Field label="Custom points for this round (optional)" tone="plain">
                  <RacePointsInput value={event.pointsTable} onChange={(v) => setEvent({ ...event, pointsTable: v })} />
                </Field>
              )}
              <ClassesInput value={event.carClasses} onChange={(v) => setEvent({ ...event, carClasses: v })} />
              <textarea aria-label="Details for the announcement & website: rules, mods, links… (optional)" className="input min-h-20" placeholder="Details for the announcement & website: rules, mods, links… (optional)"
                value={event.info} onChange={(e) => setEvent({ ...event, info: e.target.value })} />
            </>
          )}
          <button className="btn-primary w-full" disabled={busy}>Create</button>
        </form>
        )}

        {mode === "many" && <AddSeveralRounds races={races} seasonId={current?.id} onCreated={calendarChanged} />}
        </div>

        <div className="card p-5">
          <CardHead eyebrow="Schedule" title="Season races" />
          <p className="mb-2 text-sm text-light">
            One place for the whole calendar: every detail (track, time, sessions, rules text) stays editable
            here, before and after a round ran. Saving updates an announced Discord post automatically.
          </p>
          <ul className="divide-y divide-border">
            {calendar.map((r) => (
              <li key={r.id} className="py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className="min-w-[12rem] flex-1">
                    <span className="block truncate font-semibold text-dark">
                      {r.type === "TRAINING" ? "Training" : r.type === "SPECIAL" || r.isSpecialEvent ? "SE" : `Round ${r.number}`} · {r.track}
                    </span>
                    {/* When, and whether the RSVP post is up: the two things a
                        race week is checked for. Specials are never posted, so
                        they carry no mark either way. */}
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-light">
                      <span>{r.date ? `${fmtRaceDate(r.date)} · ${fmtRaceTime(r.date)}` : "No date yet"}</span>
                      {r.isCompleted ? (
                        <span className="pill bg-surface2 font-mono text-[10px] font-bold uppercase text-light">done</span>
                      ) : r.type !== "SPECIAL" && r.announced ? (
                        <span className="pill bg-emerald-500/15 font-mono text-[10px] font-bold uppercase text-ok">Announced</span>
                      ) : r.type !== "SPECIAL" && canPost ? (
                        <span className="pill bg-amber-500/15 font-mono text-[10px] font-bold uppercase text-warn">Not announced yet</span>
                      ) : null}
                    </span>
                  </span>
                  <span className="ml-auto flex shrink-0 items-center gap-3">
                    <button className="transition text-xs font-semibold text-link hover:underline"
                      disabled={busy} onClick={() => (editingId === r.id ? setEditingId(null) : startEdit(r))}>
                      {editingId === r.id ? "Close" : "Edit"}
                    </button>
                    {/* Rounds AND training sessions get the RSVP post; specials stay site-only.
                        The title sits on a wrapper too: a disabled button shows
                        no tooltip of its own in most browsers. */}
                    {/* Only where posting works: without the events webhook
                        (System → Discord) the link is left out, not greyed. */}
                    {r.type !== "SPECIAL" && !r.isCompleted && canPost && (
                      <button className="transition text-xs font-semibold text-link hover:underline"
                        disabled={busy}
                        title={r.announced ? "Posts the round again, or updates the post that is up" : "Posts the RSVP message to the events channel"}
                        onClick={() => announce(r.id)}>
                        Post to Discord
                      </button>
                    )}
                    {r.resultCount === 0 && (
                      <button className="transition text-xs font-semibold text-rose-500 hover:underline"
                        disabled={busy} onClick={() => deleteRace(r.id)}>
                        Delete
                      </button>
                    )}
                  </span>
                </div>
                {editingId === r.id && edit && (
                  <div className="mt-3 space-y-3 rounded-lg bg-surface2 p-3">
                    <div className="grid grid-cols-2 gap-3">
                      {/* A round with stored results must stay a championship
                          round — retyping it would pull its points out of the
                          standings (the backend refuses it too). */}
                      <Field label="Type" tone="plain">
                        <select className="input" value={edit.type} disabled={edit.hasResults}
                          onChange={(e) => setEdit({ ...edit, type: e.target.value })}>
                          <option value="CHAMPIONSHIP">Championship round</option>
                          <option value="TRAINING">Training / session</option>
                          <option value="SPECIAL">Special event</option>
                        </select>
                      </Field>
                      {edit.type === "CHAMPIONSHIP" && (
                        <Field label="Round #" tone="plain">
                          <input className="input" type="number" min="1" value={edit.number}
                            onChange={(e) => setEdit({ ...edit, number: e.target.value })} />
                        </Field>
                      )}
                      <Field label="Track" tone="plain">
                        <input className="input" value={edit.track}
                          onChange={(e) => setEdit({ ...edit, track: e.target.value })} />
                      </Field>
                      <Field label="Date & time" tone="plain">
                        <input className="input" type="datetime-local" value={edit.date}
                          onChange={(e) => setEdit({ ...edit, date: e.target.value })} />
                      </Field>
                      <Field label="Race day" tone="plain">
                        <select className="input" value={edit.raceFormat}
                          onChange={(e) =>
                            setEdit({ ...edit, raceFormat: e.target.value, sprintLaps: e.target.value === "SINGLE" ? "" : edit.sprintLaps })}>
                          <option value="SINGLE">One race</option>
                          <option value="SPRINT_FEATURE">Feature + sprint race</option>
                        </select>
                      </Field>
                      {edit.type === "CHAMPIONSHIP" && (
                        <Field label="Custom points for this round (optional)" tone="plain">
                          <RacePointsInput value={edit.pointsTable} onChange={(v) => setEdit({ ...edit, pointsTable: v })} />
                        </Field>
                      )}
                      <ClassesInput value={edit.carClasses || ""} onChange={(v) => setEdit({ ...edit, carClasses: v })} />
                      <QualiInput value={edit} onChange={(patch) => setEdit({ ...edit, ...patch })} />
                      <Field label={edit.raceFormat === "SPRINT_FEATURE" ? "Feature laps" : "Race laps"} tone="plain">
                        <input className="input" type="number" min="1" value={edit.raceLaps}
                          onChange={(e) => setEdit({ ...edit, raceLaps: e.target.value })} />
                      </Field>
                      {edit.raceFormat === "SPRINT_FEATURE" && (
                        <Field label="Sprint laps" tone="plain">
                          <input className="input" type="number" min="1" value={edit.sprintLaps}
                            onChange={(e) => setEdit({ ...edit, sprintLaps: e.target.value })} />
                        </Field>
                      )}
                    </div>
                    {/* The livery links of a special event close 25 hours
                        before the start unless a time is set here. Setting a
                        later one opens them again (lib/eventCars.js). */}
                    {isEvent && edit.type === "CHAMPIONSHIP" && (
                      <Field label="Liveries close (empty = 25 hours before the start)" tone="plain">
                        <div className="flex flex-wrap items-center gap-2">
                          <input aria-label="Liveries close" className="input w-auto" type="datetime-local" value={edit.liveryClosesAt}
                            onChange={(e) => setEdit({ ...edit, liveryClosesAt: e.target.value })} />
                          {edit.liveryClosesAt && (
                            <button type="button" className="btn-secondary py-1 text-xs"
                              onClick={() => setEdit({ ...edit, liveryClosesAt: "" })}>
                              Back to the usual time
                            </button>
                          )}
                        </div>
                        {fromLocalInput(edit.liveryClosesAt) && (
                          <div className="mt-1 text-xs text-light">
                            Your time zone. In UTC that is{" "}
                            <span className="font-semibold text-medium">
                              {new Date(fromLocalInput(edit.liveryClosesAt)).toLocaleString("en-GB", {
                                weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC",
                              })}{" "}
                              UTC
                            </span>
                          </div>
                        )}
                      </Field>
                    )}
                    <Field label="Details (rules, mods, links… shown in the Discord post and on the site)" tone="plain">
                      <textarea className="input min-h-24" value={edit.info}
                        onChange={(e) => setEdit({ ...edit, info: e.target.value })} />
                    </Field>
                    {/* Photo uploads/clears take effect immediately — they are
                        not part of the Save below, which is why this sits
                        under its own line rather than among the fields. */}
                    <div className="border-t border-border pt-3">
                      <RaceHero
                        race={r}
                        onSaved={(m) => { setMsg(m); setError(null); }}
                        onError={(m) => { setError(m); setMsg(null); }}
                        onChanged={reloadRaces}
                      />
                    </div>
                    <div className="flex gap-2">
                      <button className="btn-primary py-1.5 text-sm" disabled={busy || !edit.track.trim()} onClick={saveEdit}>
                        Save
                      </button>
                      <button className="btn-secondary py-1.5 text-sm" disabled={busy} onClick={() => setEditingId(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
            {(races || []).length === 0 && (
              <li className="py-2 text-sm text-light">
                No races in this season yet. Put the whole calendar in with <b className="text-medium">Several rounds</b>.
              </li>
            )}
          </ul>
        </div>
      </div>
    </div>
    </div>
  );
}

// --- SEASONS ---------------------------------------------------------------

// The league default points table, mirrored from the backend — shown as the
// placeholder so the admin can see what "default" means.
const DEFAULT_POINTS_HINT = "35, 30, 25, 22, 20, 18, 16, 14, 12, 10, 8, 7, 6, 5, 4, 3, 2, 1";

// Turn the comma-separated points input into an array (or null for "default").
// Returns { ok, value | error }.
function parsePointsInput(text) {
  const t = String(text || "").trim();
  if (!t) return { ok: true, value: null };
  const parts = t.split(/[\s,;]+/).filter(Boolean).map(Number);
  if (parts.length === 0) return { ok: true, value: null };
  if (parts.length > 40 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 1000)) {
    return { ok: false, error: "Points must be whole numbers (0 to 1000), separated by commas, e.g. 25, 18, 15" };
  }
  return { ok: true, value: parts };
}

// Home/Welcome main-card photo for one season. Uploads (no file-system access
// needed, e.g. Railway); a season without one falls back to the static
// /heroes/s<number>.jpg drop-in convention, then the shared default photo.
function SeasonHero({ season, onSaved, onError }) {
  const ask = useAsk();
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);

  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = ""; // clears the input so re-picking the same file still fires onChange
    if (!file) return;
    setBusy(true);
    try {
      // A 7680px export went up untouched once and cost the home page 3.6 MB.
      await api.uploadSeasonHero(season.id, await shrinkImage(file, { maxSide: 1920 }));
      onSaved(`Main-card photo updated for ${season.name}.`);
    } catch (err) { onError(err.message); } finally { setBusy(false); }
  }

  // Photos uploaded before the shrink above: offer to redo them in one click.
  const [heavyBytes, setHeavyBytes] = useState(0);
  useEffect(() => {
    let off = false;
    setHeavyBytes(0);
    if (!season.heroImageUrl) return;
    fetch(season.heroImageUrl, { method: "HEAD" })
      .then((r) => Number(r.headers.get("content-length")) || 0)
      .then((n) => { if (!off) setHeavyBytes(n > 700 * 1024 ? n : 0); })
      .catch(() => {});
    return () => { off = true; };
  }, [season.heroImageUrl]);

  async function shrinkExisting() {
    setBusy(true);
    try {
      const blob = await (await fetch(season.heroImageUrl)).blob();
      const file = new File([blob], "hero" + (blob.type === "image/png" ? ".png" : ".jpg"), { type: blob.type });
      const small = await shrinkImage(file, { maxSide: 1920 });
      if (small === file) throw new Error("This photo couldn't be made smaller in this browser.");
      await api.uploadSeasonHero(season.id, small);
      onSaved(`${season.name}'s photo went from ${(file.size / 1048576).toFixed(1)} MB to ${Math.round(small.size / 1024)} KB.`);
    } catch (err) { onError(err.message); } finally { setBusy(false); }
  }

  async function clear() {
    if (
      !(await ask({
        title: `Remove ${season.name}'s custom photo?`,
        body: "The home page falls back to the default.",
        danger: true,
        confirmLabel: "Remove photo",
      }))
    )
      return;
    setBusy(true);
    try {
      await api.clearSeasonHero(season.id);
      onSaved(`Main-card photo reset for ${season.name}.`);
    } catch (err) { onError(err.message); } finally { setBusy(false); }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="font-semibold text-light">Main-card photo</span>
      <input
        aria-label={`Main-card photo for ${season.name}`}
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={pick}
      />
      <button type="button" className="btn-secondary px-3 py-1 text-xs" disabled={busy}
        onClick={() => fileRef.current?.click()}>
        {season.heroImageUrl ? "Replace" : "Upload"}
      </button>
      {season.heroImageUrl && (
        <button type="button" className="font-semibold text-light transition hover:text-rose-500" disabled={busy}
          onClick={clear}>
          Reset to default
        </button>
      )}
      <span className="text-light" title="Shown on the Home/Welcome hero card, cropped to fill the panel">
        Recommended: wide landscape, at least 1920×800px
      </span>
      {heavyBytes > 0 && (
        <button type="button" className="font-semibold text-warn transition hover:text-dark" disabled={busy}
          onClick={shrinkExisting}
          title="Scales it down to 1920px wide. Looks the same on the site, loads a lot faster.">
          {(heavyBytes / 1048576).toFixed(1)} MB, make it smaller
        </button>
      )}
    </div>
  );
}

// Car image for the season's "coming soon" hero panel (the showroom shot of
// the new mod). Without one (and without a static /cars/s<n>.jpg) the panel
// simply doesn't render — no placeholder.
function SeasonCar({ season, onSaved, onError }) {
  const ask = useAsk();
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);

  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      await api.uploadSeasonCar(season.id, await shrinkImage(file, { maxSide: 1600, keepAlpha: true }));
      onSaved(`Car image updated for ${season.name}.`);
    } catch (err) { onError(err.message); } finally { setBusy(false); }
  }

  async function clear() {
    if (
      !(await ask({
        title: `Remove ${season.name}'s car image?`,
        body: "Without one the coming-soon hero shows no car panel.",
        danger: true,
        confirmLabel: "Remove image",
      }))
    )
      return;
    setBusy(true);
    try {
      await api.clearSeasonCar(season.id);
      onSaved(`Car image removed for ${season.name}.`);
    } catch (err) { onError(err.message); } finally { setBusy(false); }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="font-semibold text-light">Car image</span>
      <input
        aria-label={`Car image for ${season.name}`}
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={pick}
      />
      <button type="button" className="btn-secondary px-3 py-1 text-xs" disabled={busy}
        onClick={() => fileRef.current?.click()}>
        {season.carImageUrl ? "Replace" : "Upload"}
      </button>
      {season.carImageUrl && (
        <button type="button" className="font-semibold text-light transition hover:text-rose-500" disabled={busy}
          onClick={clear}>
          Remove
        </button>
      )}
      <span className="text-light" title="Shown beside the season announcement while the season hasn't started. Best on a dark/black background.">
        Shown in the coming-soon hero; no image = no panel
      </span>
    </div>
  );
}

// The season's preview loop: a short film the "coming soon" main card plays,
// muted and over and over, until the season's first result is in. The same
// idea as a special event's main card loop, for a championship season before
// it starts.
function SeasonPreviewLoop({ season, onSaved, onError }) {
  const ask = useAsk();
  const fileRef = useRef(null);
  const [progress, setProgress] = useState(null);
  const [busy, setBusy] = useState(false);
  const off = busy || progress !== null;

  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setProgress(0);
    try {
      await api.uploadSeasonPreviewLoop(season.id, file, setProgress);
      onSaved(`Main card loop uploaded for ${season.name}.`);
    } catch (err) {
      onError(err.message);
    } finally {
      setProgress(null);
    }
  }

  async function clear() {
    if (
      !(await ask({
        title: `Remove ${season.name}'s main card loop?`,
        body: "The coming-soon card shows its photo again.",
        danger: true,
        confirmLabel: "Remove loop",
      }))
    )
      return;
    setBusy(true);
    try {
      await api.clearSeasonPreviewLoop(season.id);
      onSaved(`Main card loop removed from ${season.name}.`);
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="font-semibold text-light">Main card loop</span>
      <input
        aria-label={`Main card loop for ${season.name}`}
        ref={fileRef}
        type="file"
        accept="video/mp4,video/webm"
        className="hidden"
        onChange={pick}
      />
      {progress !== null ? (
        <span className="font-semibold text-medium">uploading… {progress}%</span>
      ) : (
        <>
          <button type="button" className="btn-secondary px-3 py-1 text-xs" disabled={off}
            onClick={() => fileRef.current?.click()}>
            {season.previewLoopUrl ? "Replace" : "Upload"}
          </button>
          {season.previewLoopUrl && (
            <button type="button" className="font-semibold text-light transition hover:text-rose-500" disabled={off}
              onClick={clear}>
              Remove
            </button>
          )}
        </>
      )}
      <span className="text-light" title="MP4 or WebM, up to 300 MB. 1080p H.264 MP4 plays everywhere. Muted, so no sound needed.">
        Plays on the coming-soon card until the first result is in
      </span>
    </div>
  );
}

// A round's own points table, typed like the season's ("100, 80, 70, …" for
// P1, P2, P3, …). Empty = the season's table. Applies to every classification
// of the round (a sprint weekend's sprint included); the fastest-lap bonus is
// added on top as usual, and official historical points stay as they are.
function RacePointsInput({ value, onChange }) {
  return (
    <input
      className="input w-full font-mono text-xs"
      placeholder="Season table (leave empty) — or e.g. 100, 80, 70, 64, 60 for P1, P2, …"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      title="Only for a round that pays differently from the rest of the season (a double-points finale, a one-off format). Points per finishing position from P1. Empty = the season's table."
    />
  );
}

// The car classes of a multi-class race (backend lib/raceClasses.js), typed
// as a list: "GTP, GT3", fastest class first. Empty = one field, which is
// every race unless somebody fills this in. With classes, each class has its
// own positions, points, podium, pole and fastest lap, and the race page gets
// a switch between them.
function ClassesInput({ value, onChange }) {
  return (
    <Field
      className="w-full"
      label="Classes (optional, for a race with several car classes)"
      hint="Fastest class first. Leave empty for a normal race. Each class gets its own positions, points, pole and fastest lap."
      tone="plain"
    >
      <input
        className="input w-full font-mono text-xs"
        placeholder="One field (leave empty) — or e.g. GTP, GT3"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

// Pole and fastest lap per class on a multi-class race: one line per class,
// each offering only the drivers of that class. Saved together.
function ClassHonoursCard({ classes, rows, value, onChange, busy, onSave }) {
  const set = (cls, patch) => onChange({ ...value, [cls]: { ...EMPTY_HONOURS, ...(value[cls] || {}), ...patch } });
  return (
    <div className="card space-y-3 p-4">
      {classes.map((cls) => {
        const h = { ...EMPTY_HONOURS, ...(value[cls] || {}) };
        const inClass = rows.filter((r) => r.carClass === cls);
        return (
          <div key={cls} className="flex flex-wrap items-end gap-3">
            <span className="w-16 pb-2 font-display text-sm font-black uppercase text-dark">{cls}</span>
            <Field label="Pole position" tone="plain">
              <select className="input min-w-48" value={h.pole} onChange={(e) => set(cls, { pole: e.target.value })}>
                <option value="">Not on record</option>
                {inClass.map((r) => (
                  <option key={r.driverId} value={r.driverId}>{r.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Pole lap time (optional)" tone="plain">
              <input
                className="input w-36"
                type="text"
                placeholder="1:23.456"
                value={h.poleTime}
                onChange={(e) => set(cls, { poleTime: e.target.value })}
                disabled={!h.pole}
              />
            </Field>
            <Field label="Fastest lap" tone="plain">
              <select className="input min-w-48" value={h.fl} onChange={(e) => set(cls, { fl: e.target.value })}>
                <option value="">Not on record</option>
                {inClass.map((r) => (
                  <option key={r.driverId} value={r.driverId}>{r.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Fastest lap time (optional)" tone="plain">
              <input
                className="input w-36"
                type="text"
                placeholder="1:23.456"
                value={h.flTime}
                onChange={(e) => set(cls, { flTime: e.target.value })}
                disabled={!h.fl}
              />
            </Field>
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-secondary" disabled={busy} onClick={onSave}>
          Save honours
        </button>
        <span className="text-xs text-light">
          Each class has its own pole and fastest lap. Only drivers saved in a class can be picked for it, so save
          the results with their classes first. Lap times are optional.
        </span>
      </div>
    </div>
  );
}

// Points the league sets BY HAND for a season (backend lib/manualPoints.js).
// Two numbers per driver:
//   Bonus  added to what the results pay — the bonus points a league awards
//          for things the site cannot see (a pole award, laps led), or a
//          negative number for a stewards' deduction. Rounds keep scoring
//          normally, so it survives the rest of the season.
//   Total  the season total outright, for figures typed off a sheet. Wins over
//          everything, the bonus included.
// One editor for the whole table: an admin transcribing a sheet opens it,
// types down the column and saves once. Blank in both = nothing set.
function SeasonManualPoints({ season, standings, onSaved, onError, onReload }) {
  const [open, setOpen] = useState(false);
  const [edits, setEdits] = useState({}); // driverId -> { adjust, override }
  const [saving, setSaving] = useState(false);

  // What the season currently has stored, as strings ("" = unset).
  const stored = {};
  for (const r of standings) {
    stored[r.driverId] = {
      adjust: r.pointsAdjust ? String(r.pointsAdjust) : "",
      override: r.pointsOverride == null ? "" : String(r.pointsOverride),
    };
  }
  const valueOf = (id, key) => edits[id]?.[key] ?? stored[id]?.[key] ?? "";
  const set = (id, key, v) =>
    setEdits((e) => {
      const cur = e[id] || { adjust: stored[id]?.adjust ?? "", override: stored[id]?.override ?? "" };
      return { ...e, [id]: { ...cur, [key]: v } };
    });
  const changed = Object.entries(edits).filter(
    ([id, v]) => v.adjust !== (stored[id]?.adjust ?? "") || v.override !== (stored[id]?.override ?? "")
  );
  const setCount = standings.filter((r) => r.pointsAdjust || r.pointsOverride != null).length;

  async function save() {
    const entries = [];
    for (const [driverId, v] of changed) {
      const adjust = v.adjust.trim();
      const override = v.override.trim();
      if (adjust !== "" && (!Number.isInteger(Number(adjust)) || Math.abs(Number(adjust)) > 1000)) {
        return onError("A bonus must be a whole number between -1000 and 1000, or blank.");
      }
      if (override !== "" && (!Number.isInteger(Number(override)) || Number(override) < 0)) {
        return onError("A hand-set total must be a whole number of 0 or more, or blank.");
      }
      entries.push({ driverId, adjust: adjust === "" ? null : Number(adjust), override: override === "" ? null : Number(override) });
    }
    if (!entries.length) return;
    setSaving(true); onError(null);
    try {
      await api.updateSeasonManualPoints(season.id, entries);
      setEdits({});
      onSaved(`Manual points for ${season.name} saved.`);
      onReload();
    } catch (err) { onError(err.message); } finally { setSaving(false); }
  }

  return (
    <div className="rounded-lg bg-surface2/60 p-2.5">
      <button type="button" className="flex w-full items-center gap-2 text-left text-xs font-semibold text-medium"
        onClick={() => setOpen(!open)}>
        <span>Manual points</span>
        <span className="text-light">
          {setCount > 0 ? `${setCount} driver${setCount === 1 ? "" : "s"} set by hand` : "nothing set by hand"}
        </span>
        <svg viewBox="0 0 24 24" className={`ml-auto h-4 w-4 text-faint transition-transform ${open ? "rotate-180" : ""}`}
          fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="mt-2 space-y-1.5">
          <p className="text-[11px] leading-relaxed text-light">
            <b>Bonus</b> is added to the points the rounds pay — for anything the results can&rsquo;t show on their own
            (a pole award, laps led) or, negative, for a deduction. It keeps working as new rounds come in.{" "}
            <b>Total</b> replaces the season total outright, for figures typed off your own sheet, and wins over the
            bonus. Leave both blank for the normal scoring. The driver standings mark every row you touch with an
            <span className="font-mono font-bold text-warn"> M</span>; constructor points are not affected.
          </p>
          {standings.length === 0 && <p className="text-xs text-light">This season has no drivers yet.</p>}
          <ul className="max-h-72 divide-y divide-border overflow-y-auto border-y border-border">
            {standings.map((r) => (
              <li key={r.driverId} className="flex items-center gap-2 py-1.5 text-xs">
                <span className="w-7 shrink-0 text-right font-mono text-light">P{r.position}</span>
                <span className="min-w-0 flex-1 truncate font-semibold text-dark">{r.name}</span>
                <span className="w-12 shrink-0 text-right font-mono tabular-nums text-medium" title="The total as the table shows it now">
                  {r.total}
                </span>
                <label className="flex items-center gap-1 text-light">
                  Bonus
                  <input className="input w-16 py-1 text-center text-xs" type="number" step="1" placeholder="–"
                    value={valueOf(r.driverId, "adjust")} onChange={(e) => set(r.driverId, "adjust", e.target.value)}
                    title="Added to the computed season total. Negative for a deduction. Blank = none." />
                </label>
                <label className="flex items-center gap-1 text-light">
                  Total
                  <input className="input w-20 py-1 text-center text-xs" type="number" step="1" min="0" placeholder="–"
                    value={valueOf(r.driverId, "override")} onChange={(e) => set(r.driverId, "override", e.target.value)}
                    title="The season total, typed in whole. Wins over the computed points and the bonus. Blank = compute it." />
                </label>
              </li>
            ))}
          </ul>
          <div className="flex items-center gap-2">
            <button className="btn-secondary px-3 py-1 text-xs" disabled={saving || changed.length === 0} onClick={save}>
              {saving ? "Saving…" : `Save manual points${changed.length ? ` (${changed.length})` : ""}`}
            </button>
            {changed.length > 0 && (
              <button className="text-xs font-semibold text-light transition hover:text-medium" disabled={saving}
                onClick={() => setEdits({})}>Discard</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// Per-season scoring editor: how many worst rounds are dropped (0 = none) and
// the points-per-position table (empty = league default).
// One scoring rule: a label, its field(s), and a line saying what it does and
// what the default is.
function ScoringRow({ label, hint, children }) {
  return (
    <div className="grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-[7rem_minmax(0,1fr)]">
      <div className="pt-1.5 text-xs font-semibold text-medium">{label}</div>
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">{children}</div>
        {hint && <p className="text-[11px] leading-relaxed text-light">{hint}</p>}
      </div>
    </div>
  );
}

function SeasonScoring({ season, onSaved, onError }) {
  const stored = season.pointsTable ? JSON.parse(season.pointsTable).join(", ") : "";
  const storedTeamDrop = season.teamDropWorst == null ? "" : String(season.teamDropWorst);
  const storedTeamMode = season.teamDropMode === "rounds" ? "rounds" : "results";
  const storedFl = String(season.fastestLapPoints || 0);
  const [drop, setDrop] = useState(String(season.dropWorst ?? 3));
  const [teamDrop, setTeamDrop] = useState(storedTeamDrop);
  const [teamMode, setTeamMode] = useState(storedTeamMode);
  const [points, setPoints] = useState(stored);
  // Bonus for the fastest race lap (0 = none): paid on top of the finishing
  // points to the classified finisher who set the race's best lap, in the
  // sprint and the feature race alike.
  const [flPoints, setFlPoints] = useState(storedFl);
  // The champion when the league decided it by a rule the points do not
  // express ("" = most points wins). The season's drivers come from its own
  // standings, so the picker lists them in table order.
  const storedChampion = season.championDriverId || "";
  const [champion, setChampion] = useState(storedChampion);
  const drivers = useApi(useCallback(() => api.driverStandings(season.number).catch(() => ({ standings: [] })), [season.number]));
  const [saving, setSaving] = useState(false);
  const dirty =
    drop !== String(season.dropWorst ?? 3) ||
    teamDrop.trim() !== storedTeamDrop ||
    teamMode !== storedTeamMode ||
    points.trim() !== stored ||
    champion !== storedChampion ||
    (flPoints.trim() === "" ? "0" : flPoints.trim()) !== storedFl;

  async function save() {
    const n = Number(drop);
    if (!Number.isInteger(n) || n < 0 || n > 10) return onError("Dropped rounds must be a whole number between 0 and 10.");
    let teamVal = null;
    if (teamDrop.trim() !== "") {
      const t = Number(teamDrop);
      if (!Number.isInteger(t) || t < 0 || t > 24) return onError("Team dropped rounds must be a whole number between 0 and 24, or blank.");
      teamVal = t;
    }
    const parsed = parsePointsInput(points);
    if (!parsed.ok) return onError(parsed.error);
    const fl = flPoints.trim() === "" ? 0 : Number(flPoints);
    if (!Number.isInteger(fl) || fl < 0 || fl > 100) return onError("Fastest lap points must be a whole number between 0 and 100.");
    setSaving(true); onError(null);
    try {
      await api.updateSeason(season.id, {
        dropWorst: n,
        teamDropWorst: teamDrop.trim() === "" ? null : teamVal,
        teamDropMode: teamDrop.trim() === "" ? null : teamMode,
        pointsTable: parsed.value,
        fastestLapPoints: fl,
        championDriverId: champion || null,
      });
      onSaved(`Scoring for ${season.name} saved.`);
    } catch (err) { onError(err.message); } finally { setSaving(false); }
  }

  // What the team-drop number means in each mode, so the admin sees the
  // difference at a glance (e.g. 6 results ≈ 3 whole rounds for 2-car teams).
  const teamModeHint =
    teamMode === "rounds"
      ? "Drops each team's N lowest WHOLE round totals (unrun rounds count as 0). This is how the league's official sheet calculates."
      : "Drops each team's N lowest single-driver round scores, however they're spread across the drivers.";

  return (
    <div className="space-y-3">
      {/* One line per rule: what it is, the field, and what the league does
          when it is left as it comes (the default), so nobody has to guess. */}
      <ScoringRow label="Points table" hint={
        points.trim()
          ? <>This season pays its own table. Empty it to go back to the league default ({DEFAULT_POINTS_HINT}).</>
          : <>Empty = the league default: <span className="font-mono text-medium">{DEFAULT_POINTS_HINT}</span> (P1 to P18).</>
      }>
        <input aria-label="Points per finishing position" className="input min-w-0 flex-1 py-1.5 font-mono text-xs"
          placeholder="League default"
          value={points} onChange={(e) => setPoints(e.target.value)} title="Points per finishing position, starting at P1. Leave empty for the league default." />
        {!points.trim() && (
          <button type="button" className="btn-secondary shrink-0 px-2.5 py-1 text-xs" onClick={() => setPoints(DEFAULT_POINTS_HINT)}>
            Fill in the default
          </button>
        )}
      </ScoringRow>

      <ScoringRow label="Drivers drop" hint="How many of each driver's worst rounds don't count. League default: 3. 0 = every round counts.">
        <input className="input w-16 py-1.5 text-center text-xs" type="number" min="0" max="10" aria-label="Rounds each driver drops"
          value={drop} onChange={(e) => setDrop(e.target.value)} />
        <span className="text-xs text-light">worst rounds</span>
      </ScoringRow>

      <ScoringRow label="Teams drop" hint={
        teamDrop.trim() === ""
          ? "Empty (the default) = a team loses whatever its drivers drop. Set a number for the team table's own rule."
          : teamModeHint
      }>
        <input className="input w-16 py-1.5 text-center text-xs" type="number" min="0" max="24" placeholder={NO_VALUE} aria-label="Rounds each team drops"
          value={teamDrop} onChange={(e) => setTeamDrop(e.target.value)} />
        <span className="text-xs text-light">worst</span>
        <select className="input min-w-0 py-1.5 text-xs" value={teamMode} onChange={(e) => setTeamMode(e.target.value)}
          disabled={teamDrop.trim() === ""} aria-label="How a team's dropped rounds are counted">
          <option value="rounds">whole rounds (both drivers added up)</option>
          <option value="results">single driver results</option>
        </select>
      </ScoringRow>

      <ScoringRow label="Fastest lap" hint="Bonus points for the fastest race lap, only if that driver finishes. Default: 0, no bonus.">
        <input className="input w-16 py-1.5 text-center text-xs" type="number" min="0" max="100" aria-label="Fastest lap bonus points"
          value={flPoints} onChange={(e) => setFlPoints(e.target.value)} />
        <span className="text-xs text-light">points</span>
      </ScoringRow>

      <ScoringRow label="Champion" hint="Default: whoever has the most points. Pick a driver only when the league decided the title by another rule.">
        <select className="input min-w-0 max-w-xs flex-1 py-1.5 text-xs" value={champion} onChange={(e) => setChampion(e.target.value)} aria-label="Champion">
          <option value="">Most points (default)</option>
          {(drivers.data?.standings || []).map((d) => (
            <option key={d.driverId} value={d.driverId}>P{d.position} · {d.name}</option>
          ))}
        </select>
      </ScoringRow>

      <div className="flex justify-end">
        <button className="btn-primary px-4 py-1.5 text-sm" disabled={saving || !dirty} onClick={save}>
          {saving ? "Saving…" : "Save scoring"}
        </button>
      </div>
      <p className="text-[11px] leading-relaxed text-light">
        <b className="text-medium">Drivers:</b>{" "}
        {Number(drop) > 0
          ? `each driver's ${drop} worst round${Number(drop) === 1 ? " doesn't" : "s don't"} count.`
          : "every round counts."}{" "}
        <b className="text-medium">Constructors:</b>{" "}
        {teamDrop.trim() === "" ? (
          Number(drop) > 0
            ? <>a driver&rsquo;s dropped rounds don&rsquo;t count for their team either. </>
            : <>every round counts. </>
        ) : Number(teamDrop) === 0 ? (
          <>every round counts. </>
        ) : teamMode === "rounds" ? (
          <>
            each team&rsquo;s {teamDrop} worst round{Number(teamDrop) === 1 ? " doesn't" : "s don't"} count, a round being both
            drivers&rsquo; points added up (like the official sheet).{" "}
            {Number(drop) > 0 && Number(teamDrop) !== Number(drop) && (
              <b className="text-warn">That is not the same number as the drivers&rsquo; {drop}. </b>
            )}
          </>
        ) : (
          <>
            each team&rsquo;s {teamDrop} worst single driver result{Number(teamDrop) === 1 ? " doesn't" : "s don't"} count, so a
            round can count for one driver and not the other.{" "}
          </>
        )}
        {points.trim() ? "Custom points table." : "League default points table."}{" "}
        {Number(flPoints) > 0 && (
          <>The fastest race lap pays +{Number(flPoints)} to its driver if they finish the race. </>
        )}
        {champion && (
          <>Champion set by hand: {(drivers.data?.standings || []).find((d) => d.driverId === champion)?.name || "the chosen driver"} tops the final table whatever the points say.</>
        )}
      </p>
      {/* The hand on the totals themselves: bonus points the results cannot
          show, deductions, or a total typed off the league's own sheet. */}
      <SeasonManualPoints
        season={season}
        standings={drivers.data?.standings || []}
        onSaved={onSaved}
        onError={onError}
        onReload={() => drivers.reload()}
      />
    </div>
  );
}

// What a season is CALLED: its display name, its round number and the game
// subtitle under it. All three were typed once in the create form and then
// stuck for good — a season entered as "Season 7" in a series whose sixth
// season it actually is could only be put right in the database. The PUT has
// always accepted these fields; this is the way in from the site.
//
// Name and number are edited together on purpose. The number is not
// decoration: it keys the ?season= in every public link and is what the parts
// of the site that print "Season <n>" read, so renaming alone would leave the
// old number in the page titles of a correctly named season. Nothing stores a
// season number anywhere — every reading of it comes from this row — so a
// corrected number simply reads right everywhere from the next load.
function SeasonIdentity({ season, onSaved, onError }) {
  const storedName = season.name || "";
  const storedNumber = String(season.number ?? "");
  const storedGame = season.game || "";
  const [name, setName] = useState(storedName);
  const [number, setNumber] = useState(storedNumber);
  const [game, setGame] = useState(storedGame);
  const [saving, setSaving] = useState(false);
  const dirty =
    name.trim() !== storedName || number.trim() !== storedNumber || game.trim() !== storedGame;

  async function save() {
    if (!name.trim()) return onError("A season needs a name.");
    const n = Number(number);
    if (!Number.isInteger(n) || n < 1 || n > 999)
      return onError("The season number must be a whole number between 1 and 999.");
    const renumbered = n !== Number(season.number);
    setSaving(true); onError(null);
    try {
      await api.updateSeason(season.id, { name: name.trim(), number: n, game: game.trim() || null });
      onSaved(
        renumbered
          ? `Saved. ${name.trim()} is now season number ${n} of its series.`
          : `Saved. The season is now called ${name.trim()}.`
      );
      // The season switcher and every season-scoped read key on the NUMBER,
      // and those providers only refetch their list on this event (the series
      // panel's rename nudges them the same way). Without it the site keeps
      // asking for a number that no longer exists until the next full reload.
      if (renumbered) window.dispatchEvent(new Event("nabs-auth"));
    } catch (err) { onError(err.message); } finally { setSaving(false); }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-surface2/60 p-2.5">
      <label className="flex items-center gap-1.5 text-xs text-light">
        Name
        <input aria-label={`Name of ${season.name}`} className="input min-w-36 py-1 text-xs" value={name}
          onChange={(e) => setName(e.target.value)}
          title="What the site calls this season everywhere: the switcher, the headings, the standings." />
      </label>
      <label className="flex items-center gap-1.5 text-xs text-light">
        Number
        <input aria-label={`Number of ${season.name}`} className="input w-16 py-1 text-center text-xs" type="number" min="1" max="999"
          value={number} onChange={(e) => setNumber(e.target.value)}
          title="Which season of ITS SERIES this is — unique within the series, and free to repeat a number another series uses. It keys the ?season= in public links and the places that print 'Season <n>', so keep it in step with the name." />
      </label>
      <label className="flex min-w-40 flex-1 items-center gap-1.5 text-xs text-light">
        Game
        <input aria-label={`Game of ${season.name}`} className="input min-w-32 flex-1 py-1 text-xs" value={game} placeholder={NO_VALUE}
          onChange={(e) => setGame(e.target.value)}
          title="The subtitle under the season name, e.g. F1 2010 · Assetto Corsa" />
      </label>
      <button className="btn-secondary px-3 py-1 text-xs" disabled={saving || !dirty} onClick={save}>
        {saving ? "Saving…" : "Save name"}
      </button>
    </div>
  );
}

// One labelled part of a season's settings. `summary` is what a folded
// section says about itself, so the season can be read without opening
// everything; `open` is whether it starts open.
function SeasonSection({ title, summary, open: startOpen = false, children }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <section className="rounded-xl border border-border bg-surface/40">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-3 py-2.5 text-left"
      >
        <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-medium">{title}</span>
        {!open && summary && <span className="min-w-0 flex-1 truncate text-xs text-light">{summary}</span>}
        {open && <span className="flex-1" />}
        {open ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-light" strokeWidth={2} aria-hidden="true" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-light" strokeWidth={2} aria-hidden="true" />
        )}
      </button>
      {open && <div className="space-y-3 border-t border-border px-3 py-3">{children}</div>}
    </section>
  );
}

function Seasons({ gotoRaces, gotoInSeason }) {
  const ask = useAsk();
  const { data: seasons, reload } = useApi(useCallback(() => api.adminSeasons(), []));
  const { season: editingSeason } = useSeason();
  const { current: editingSeries } = useSeries();
  const isEvent = editingSeries?.kind === "event";
  const [form, setForm] = useState({ number: "", name: "", game: "", dropWorst: "3", points: "" });
  const [cloneFrom, setCloneFrom] = useState({}); // seasonId -> sourceSeasonId
  // Which seasons are unfolded. Every season carries a photo, a car picture, a
  // scoring block and a roster-copy row, so eight of them open at once was a
  // wall of controls with no way to see the list itself. Collapsed, the row
  // still says everything you'd scan for (name, state, contents).
  // null = untouched, which reads as "the season you're editing is open".
  const [openIds, setOpenIds] = useState(null);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function create(e) {
    e.preventDefault();
    setBusy(true); setError(null); setMsg(null);
    try {
      const parsed = parsePointsInput(form.points);
      if (!parsed.ok) throw new Error(parsed.error);
      await api.createSeason({
        number: Number(form.number),
        name: form.name.trim(),
        game: form.game.trim() || null,
        dropWorst: Number(form.dropWorst) || 0,
        pointsTable: parsed.value,
      });
      setMsg(`Season ${form.name} created. It is not public yet. Activate it when ready.`);
      setForm({ number: "", name: "", game: "", dropWorst: "3", points: "" });
      reload();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  // A special event is one race: no season planning, just the one season that
  // holds its race and roster. Private like every new season, and every
  // result counts (dropping a driver's worst round would drop the only one).
  async function setUpEvent() {
    setBusy(true); setError(null); setMsg(null);
    try {
      await api.createSeason({ number: 1, name: editingSeries.name, game: editingSeries.game || null, dropWorst: 0 });
      setMsg(`${editingSeries.name} is set up. Next: its race in Races & Events, then its drivers.`);
      reload();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function activate(id) {
    setBusy(true); setError(null); setMsg(null);
    try { await api.activateSeason(id); setMsg("Active season changed. Reload the site to see it as the default."); reload(); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function togglePublic(s) {
    setBusy(true); setError(null); setMsg(null);
    try {
      await api.updateSeason(s.id, { isPublic: !s.isPublic });
      setMsg(s.isPublic ? `${s.name} is now private. It stays hidden from the public until you publish it.` : `${s.name} is now public.`);
      reload();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  // Driver rating cards per season. The ratings are built from race telemetry
  // the early seasons never produced, so their cards would be guesswork —
  // seasons 1-4 start switched off. OFF removes the "Cards" view from that
  // season's driver standings and leaves the driver page on a plain avatar.
  async function toggleCards(s) {
    setBusy(true); setError(null); setMsg(null);
    try {
      await api.updateSeason(s.id, { cardsEnabled: !s.cardsEnabled });
      setMsg(
        s.cardsEnabled
          ? `${s.name} no longer shows driver cards. The Cards view is gone from its standings.`
          : `${s.name} shows driver cards again.`
      );
      reload();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  // Division 2: a second field for newcomers, racing the same evening on the
  // second server with its own teams (tier "Division 2") and standings. ON
  // splits the sign-up into two grids, adds the Division 2 tables and the
  // Division 1 / Division 2 switch on the Live page.
  async function toggleDivision2(s) {
    setBusy(true); setError(null); setMsg(null);
    try {
      await api.updateSeason(s.id, { division2: !s.division2 });
      setMsg(
        s.division2
          ? `${s.name} runs one division again.`
          : `${s.name} now runs Division 2. Give it teams on the Teams tab (tier "Division 2") and put newcomers in them. Reserves stay in the one Reserve pool and get into a race by taking over a seat on the Driver Market, in either division.`
      );
      reload();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  // "Coming up" strip on Home/Welcome: an announced upcoming season advertises
  // itself there (name, game, opener + car picture) even while still private.
  async function toggleAnnounce(s) {
    setBusy(true); setError(null); setMsg(null);
    try {
      await api.updateSeason(s.id, { isAnnounced: !s.isAnnounced });
      setMsg(
        s.isAnnounced
          ? `${s.name} is no longer announced on the home page.`
          : `${s.name} now shows in the "Coming up" strip on the home page (name, game and opener only).`
      );
      reload();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  // what: "teams" | "roster" | "drivers"
  async function clone(targetId, what) {
    const fromId = cloneFrom[targetId];
    if (!fromId) return;
    setBusy(true); setError(null); setMsg(null);
    try {
      if (what === "roster") {
        const r = await api.cloneRoster(targetId, fromId);
        setMsg(`Copied ${r.teamsCreated} team(s) and ${r.driversCreated} driver(s) into this season. Adjust them under Teams / Drivers.`);
      } else if (what === "drivers") {
        const r = await api.cloneDrivers(targetId, fromId);
        // Whoever could not be placed is named rather than counted: the number
        // alone would send the admin through the whole entry list to find out
        // who is missing, which is the work this button exists to save.
        const left = r.skipped || [];
        const unplaced = left.filter((x) => !/already/.test(x.reason));
        setMsg(
          `Copied ${r.created} driver(s) into the teams of this season.` +
            (unplaced.length
              ? ` ${unplaced.length} could not be placed (no team of that name here): ${unplaced
                  .slice(0, 6)
                  .map((x) => x.name)
                  .join(", ")}${unplaced.length > 6 ? ", …" : ""}.`
              : "") +
            (left.length > unplaced.length ? ` ${left.length - unplaced.length} were on the roster already.` : "")
        );
      } else {
        const r = await api.cloneTeams(targetId, fromId);
        setMsg(`Copied ${r.created} team(s) into this season. Edit them under the Teams tab.`);
      }
      reload();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  const shownOpen =
    openIds ?? new Set((seasons || []).filter((s) => s.number === editingSeason).map((s) => s.id));
  const toggleOpen = (id) =>
    setOpenIds(() => {
      const next = new Set(shownOpen);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function remove(s) {
    const { teams, drivers, races } = s._count;
    const hasContent = teams > 0 || drivers > 0 || races > 0;

    if (!hasContent) {
      if (!(await ask({ title: `Delete ${s.name}?`, danger: true, confirmLabel: "Delete season" }))) return;
    } else {
      // Deleting a filled season wipes its teams, drivers and races. Make the
      // admin type the season's name so this can't happen on a stray click.
      // (A DB backup is created automatically right before the delete.)
      const ok = await ask({
        title: `Delete ${s.name}?`,
        body:
          `${s.name} still holds ${teams} team(s), ${drivers} driver(s) and ${races} race(s).\n` +
          `Deleting removes ALL of it (a database backup is made first).`,
        danger: true,
        confirmLabel: "Delete season",
        confirmWith: s.name,
      });
      if (!ok) return;
    }

    setBusy(true); setError(null); setMsg(null);
    try {
      await api.deleteSeason(s.id, hasContent);
      setMsg(`${s.name} deleted${hasContent ? " (backup created first, see the Health tab)" : ""}.`);
      reload();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  return (
    <div>
    {/* Every message of this tab, wherever the click was: a season row, its
        photo, its scoring, the roster copy (see TabNotice). */}
    <TabNotice msg={msg} error={error} onClose={() => { setMsg(null); setError(null); }} />
    <div className="space-y-6">
    {seasons && !isEvent && <AdminSeasonWizard seasons={seasons} reload={reload} gotoInSeason={gotoInSeason} />}
    <SeriesPanel />
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      {isEvent ? (
        <div className="card space-y-4 p-5">
          <CardHead eyebrow="Special event" title={(seasons || []).length ? "The event is set up" : "Set up the event"} />
          {(seasons || []).length ? (
            <p className="text-sm text-light">
              {editingSeries.name} has what holds its race and roster. Its race goes in{" "}
              <span className="font-semibold text-medium">Races &amp; Events</span>, its drivers in{" "}
              <span className="font-semibold text-medium">Drivers</span> (&ldquo;Bring the whole league&rdquo;). It stays
              private until you make the series public.
            </p>
          ) : (
            <>
              <p className="text-sm text-light">
                A special event is one race, so it needs no season planning. One click creates what holds its race and
                roster: private, and every result counts. Then put its race in{" "}
                <span className="font-semibold text-medium">Races &amp; Events</span> and bring its drivers over in{" "}
                <span className="font-semibold text-medium">Drivers</span>.
              </p>
              <button type="button" className="btn-primary w-full" disabled={busy || !seasons} onClick={setUpEvent}>
                {busy ? "Setting up…" : `Set up ${editingSeries.name}`}
              </button>
            </>
          )}
          {(seasons || []).length > 0 && gotoRaces && (
            <button type="button" className="btn-secondary w-full" onClick={() => gotoRaces(seasons[0])}>
              Races &amp; Events →
            </button>
          )}
        </div>
      ) : (
      <form onSubmit={create} className="card space-y-4 p-5">
        <CardHead eyebrow="Seasons" title="Create a season" />
        <p className="text-sm text-light">
          A new season starts empty. Create it, copy or add teams &amp; drivers, schedule its races
          in the <span className="font-semibold text-medium">Races &amp; Events</span> tab (or via
          &ldquo;Schedule races&rdquo; below), then activate it to make it the public default. Old
          seasons stay available in the switcher.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <input aria-label="Number" className="input" type="number" placeholder="Number (e.g. 8)" value={form.number}
            onChange={(e) => setForm({ ...form, number: e.target.value })} required />
          <input aria-label="Name" className="input" placeholder="Name (e.g. Season 8)" value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        </div>
        <input aria-label="Game / subtitle" className="input" placeholder="Game / subtitle (e.g. F1 2010 · Assetto Corsa)" value={form.game}
          onChange={(e) => setForm({ ...form, game: e.target.value })} />
        {/* scoring rules — editable again later on each season in the list */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-light">
            Dropped rounds
            <input className="input w-14 py-1.5 text-center text-xs" type="number" min="0" max="10" value={form.dropWorst}
              onChange={(e) => setForm({ ...form, dropWorst: e.target.value })}
              title="How many of each driver's/team's lowest-scoring rounds don't count (0 = every round counts)" />
          </label>
          <input aria-label="Points per finishing position" className="input min-w-40 flex-1 py-1.5 font-mono text-xs" value={form.points}
            onChange={(e) => setForm({ ...form, points: e.target.value })}
            placeholder="Points P1, P2, … (empty = league default)"
            title={`Points per finishing position, starting at P1. Default: ${DEFAULT_POINTS_HINT}`} />
        </div>
        <button className="btn-primary w-full" disabled={busy}>{busy ? "Saving…" : "Create season"}</button>
      </form>
      )}

      <div className="card p-5">
        <CardHead eyebrow="All seasons" title={`Seasons (${(seasons || []).length})`} />
        <ul className="divide-y divide-border">
          {(seasons || []).map((s) => {
          const open = shownOpen.has(s.id);
          return (
            <li key={s.id}>
              {/* Folded head: the whole row is the toggle, so everything below
                  it stays out of the way until this season is the one being
                  worked on. */}
              <button
                type="button"
                onClick={() => toggleOpen(s.id)}
                aria-expanded={open}
                className="flex w-full items-center gap-3 py-3 text-left"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-display text-base font-bold text-dark">{s.name}</span>
                  {s.isActive && <span className="ml-2 pill bg-emerald-500/15 text-ok">active</span>}
                  {!s.isActive && s.isPublic === false && (
                    <span className="ml-2 pill bg-rose-500/15 text-rose-600">private · hidden</span>
                  )}
                  {s.isAnnounced && !s.isActive && (
                    <span className="ml-2 pill bg-sky-500/15 text-sky-600">announced</span>
                  )}
                  {s.cardsEnabled === false && (
                    <span className="ml-2 pill bg-amber-500/15 text-amber-600">no driver cards</span>
                  )}
                  {s.division2 && (
                    <span className="ml-2 pill bg-violet-500/15 text-violet-600">Division 2</span>
                  )}
                  <div className="text-xs text-light">
                    {s.game || NO_VALUE} · {s._count.teams} teams · {s._count.drivers} drivers · {s._count.races} races
                  </div>
                </div>
                <svg viewBox="0 0 24 24" className={`h-4 w-4 shrink-0 text-light transition ${open ? "rotate-180" : ""}`}
                  fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </button>
              {open && (
                <div className="space-y-2 pb-3">
                  {/* Where the season stands and the steps that change it. */}
                  <SeasonSection
                    title="Status"
                    open
                    summary={s.isActive ? "Active" : s.isPublic ? "Public" : "Private"}
                  >
                    <p className="text-sm text-medium">
                      {s.isActive
                        ? "The active season: public, and what the site shows by default."
                        : s.isPublic
                          ? "Public: visitors can open it in the season switcher. Not the default."
                          : "Private: hidden from visitors until you make it public or active."}
                      {!s.isActive && s.isAnnounced && " Announced on the home page as coming up."}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      {!s.isActive && (
                        <button className="btn-primary px-3 py-1.5 text-sm" disabled={busy} onClick={() => activate(s.id)}>
                          Make it the active season
                        </button>
                      )}
                      {!s.isActive && (
                        <button className="btn-secondary px-3 py-1.5 text-sm" disabled={busy}
                          onClick={() => togglePublic(s)}
                          title={s.isPublic ? "Hide this season from the public" : "Publish this season to the public"}>
                          {s.isPublic ? "Make private" : "Make public"}
                        </button>
                      )}
                      {/* only an UPCOMING season can advertise itself */}
                      {!s.isActive && s.number > ((seasons || []).find((o) => o.isActive)?.number ?? -Infinity) && (
                        <button className="btn-secondary px-3 py-1.5 text-sm" disabled={busy}
                          onClick={() => toggleAnnounce(s)}
                          title={s.isAnnounced
                            ? "Remove the 'Coming up' strip from the home page"
                            : "Show a 'Coming up' strip on the home page (name, game and opener only), even while the season is private"}>
                          {s.isAnnounced ? "Stop announcing" : "Announce on Home"}
                        </button>
                      )}
                      <button className="btn-secondary px-3 py-1.5 text-sm" disabled={busy}
                        onClick={() => gotoRaces?.(s)}
                        title="Switch to this season and open the race calendar">
                        Open the calendar
                      </button>
                    </div>
                  </SeasonSection>

                  <SeasonSection title="Name and game" open summary={`${s.name} · No. ${s.number} · ${s.game || "no game set"}`}>
                    <SeasonIdentity key={`${s.id}-${s.number}-${s.name}-${s.game || ""}`} season={s}
                      onSaved={(m) => { setMsg(m); reload(); }} onError={setError} />
                  </SeasonSection>

                  <SeasonSection
                    title="Features"
                    summary={`Division 2 ${s.division2 ? "on" : "off"} · driver cards ${s.cardsEnabled === false ? "off" : "on"}`}
                  >
                    <CheckField
                      checked={!!s.division2}
                      disabled={busy}
                      onChange={() => toggleDivision2(s)}
                      label="Run Division 2"
                      hint="A second field for newcomers, racing at the same time on the second server, with its own teams and standings."
                    />
                    {/* Also for the running season: it may want its cards off just as much. */}
                    <CheckField
                      checked={s.cardsEnabled !== false}
                      disabled={busy}
                      onChange={() => toggleCards(s)}
                      label="Show driver rating cards"
                      hint="The Cards view in the standings and the card on the driver page. Off for seasons raced without the data the ratings are built from."
                    />
                  </SeasonSection>

                  <SeasonSection
                    title="Pictures"
                    summary={[
                      s.heroImageUrl ? "own main-card photo" : "default main-card photo",
                      s.carImageUrl ? "car image" : null,
                      s.previewLoopUrl ? "main card loop" : null,
                    ].filter(Boolean).join(" · ")}
                  >
                    <SeasonHero season={s} onSaved={(m) => { setMsg(m); reload(); }} onError={setError} />
                    <SeasonCar season={s} onSaved={(m) => { setMsg(m); reload(); }} onError={setError} />
                    <SeasonPreviewLoop season={s} onSaved={(m) => { setMsg(m); reload(); }} onError={setError} />
                  </SeasonSection>

                  <SeasonSection
                    title="Scoring"
                    summary={[
                      s.dropWorst ? `${s.dropWorst} worst rounds dropped` : "every round counts",
                      s.pointsTable ? "own points table" : "league default points",
                      s.fastestLapPoints ? `${s.fastestLapPoints} for fastest lap` : null,
                    ].filter(Boolean).join(" · ")}
                  >
                    <SeasonScoring key={`${s.id}-${s.dropWorst}-${s.teamDropWorst ?? "x"}-${s.teamDropMode ?? "x"}-${s.fastestLapPoints || 0}-${s.championDriverId || ""}-${s.pointsTable || ""}`} season={s}
                      onSaved={(m) => { setMsg(m); reload(); }} onError={setError} />
                  </SeasonSection>

                  <SeasonSection title="Awards" summary="The league's own awards, shown in the Hall of Fame">
                    <AdminSeasonAwards season={s} onSaved={setMsg} onError={setError} />
                  </SeasonSection>

                  {(seasons || []).length > 1 && (
                    <SeasonSection title="Teams and drivers" summary={`${s._count.teams} teams · ${s._count.drivers} drivers · copy from another season`}>
                      <p className="text-xs text-light">
                        For a new season the guide at the top of this tab does this step by step. Here: copy from another
                        season in one go.
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <select aria-label={`Season to copy teams and drivers into ${s.name} from`} className="input py-1 text-xs" value={cloneFrom[s.id] || ""}
                          onChange={(e) => setCloneFrom({ ...cloneFrom, [s.id]: e.target.value })}>
                          <option value="">Copy from…</option>
                          {(seasons || []).filter((o) => o.id !== s.id && o._count.teams > 0).map((o) => (
                            <option key={o.id} value={o.id}>{o.name} ({o._count.teams} teams, {o._count.drivers} drivers)</option>
                          ))}
                        </select>
                        <button className="btn-secondary px-3 py-1 text-xs" disabled={busy || !cloneFrom[s.id]}
                          onClick={() => clone(s.id, "teams")}>Teams only</button>
                        <button className="btn-secondary px-3 py-1 text-xs" disabled={busy || !cloneFrom[s.id]}
                          onClick={() => clone(s.id, "drivers")}
                          title="Copies only the drivers, into the teams this season already has (matched by team name). Creates no teams; anyone whose team isn't here is listed instead.">
                          Drivers only</button>
                        <button className="btn-secondary px-3 py-1 text-xs" disabled={busy || !cloneFrom[s.id]}
                          onClick={() => clone(s.id, "roster")} title="Copies teams AND drivers as the new season's starting roster">
                          Teams + drivers</button>
                      </div>
                    </SeasonSection>
                  )}

                  {/* any non-active season is deletable; a filled one requires
                      typing its name and is backed up first (server-enforced) */}
                  {!s.isActive && (
                    <div className="flex justify-end pt-1">
                      <button className="text-xs font-semibold text-light transition hover:text-bad" disabled={busy}
                        onClick={() => remove(s)}>Delete this season</button>
                    </div>
                  )}
                </div>
              )}
            </li>
          );
          })}
        </ul>
      </div>
    </div>
    </div>
    </div>
  );
}

// Dark-mode logo mark for one series (the nav wordmark on dark backgrounds).
// Light mode always shows the shared logo-light.png (a plain black mark reads
// fine on any series' colour), so only this one variant is overridable.
// Recommended: a transparent PNG, square, at least 512x512 — matches the
// shared default's own 1080x1080.
function SeriesLogo({ series, onSaved, onError }) {
  const ask = useAsk();
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);

  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      await api.uploadSeriesLogo(series.id, file);
      onSaved(`Logo updated for ${series.name}.`);
    } catch (err) { onError(err.message); } finally { setBusy(false); }
  }

  async function clear() {
    if (
      !(await ask({
        title: `Remove ${series.name}'s custom logo?`,
        body: "It falls back to the default NABS mark.",
        danger: true,
        confirmLabel: "Remove logo",
      }))
    )
      return;
    setBusy(true);
    try {
      await api.clearSeriesLogo(series.id);
      onSaved(`Logo reset for ${series.name}.`);
    } catch (err) { onError(err.message); } finally { setBusy(false); }
  }

  return (
    <>
      <input aria-label={`Logo for ${series.name}`} ref={fileRef} type="file" accept="image/png,image/webp,image/svg+xml" className="hidden" onChange={pick} />
      <button type="button" className="transition text-xs font-semibold text-link hover:underline" disabled={busy}
        onClick={() => fileRef.current?.click()} title="Dark-mode nav logo, recommended: transparent PNG, square, 512px+">
        {series.logoDarkUrl ? "Replace logo" : "Upload logo"}
      </button>
      {series.logoDarkUrl && (
        <button type="button" className="text-xs font-semibold text-light transition hover:text-link" disabled={busy}
          onClick={clear}>
          Reset logo
        </button>
      )}
    </>
  );
}

// The series' promo: its two films, the full promo film (the promo page plays
// it; the main card too while there is no loop) and a short loop for the main
// card, and the switch for the promo page every visitor gets once on arrival.
// "Preview" opens that page on the real site without switching it on.
function SeriesPromo({ series, busy: panelBusy, onSaved, onError }) {
  const [busy, setBusy] = useState(false);
  const off = panelBusy || busy;

  async function togglePromo() {
    const on = !series.promoAt;
    setBusy(true);
    try {
      await api.updateSeries(series.id, { promo: on });
      onSaved(
        on
          ? series.isPublic
            ? `Promo page on: everyone who opens ${series.name}'s page sees the promo once.`
            : `Promo page on: admins see it once on ${series.name}'s page, visitors too once the series is public.`
          : `Promo page off for ${series.name}.`
      );
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function setRepeat(every) {
    setBusy(true);
    try {
      await api.updateSeries(series.id, { promoRepeat: every });
      onSaved(
        every
          ? `${series.name}'s promo now shows every time someone comes to the series.`
          : `${series.name}'s promo now shows once per visitor.`
      );
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg bg-surface2/60 px-3 py-2 text-xs">
      <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-eyebrow">Promo</span>
      <FilmSlot
        series={series}
        kind="promo"
        label="Film"
        url={series.promoVideoUrl}
        title="The full film of the promo page (and of the main card while there is no loop). MP4 or WebM, up to 300 MB; 1080p H.264 MP4 plays everywhere"
        off={off}
        onSaved={onSaved}
        onError={onError}
      />
      <span className="h-3 w-px bg-border" />
      <FilmSlot
        series={series}
        kind="phone"
        label="Phone film (9:16)"
        url={series.promoPhoneUrl}
        title="The promo film cut upright for phones. Phones held upright get this one, everything else the film above. MP4 or WebM, up to 300 MB"
        off={off}
        onSaved={onSaved}
        onError={onError}
      />
      <span className="h-3 w-px bg-border" />
      <FilmSlot
        series={series}
        kind="loop"
        label="Main card loop"
        url={series.promoLoopUrl}
        title="A short clip the main card plays over and over, muted. MP4 or WebM, up to 300 MB"
        off={off}
        onSaved={onSaved}
        onError={onError}
      />
      <span className="h-3 w-px bg-border" />
      <CaptionsSlot series={series} off={off} onSaved={onSaved} onError={onError} />
      {series.kind === "event" && (
        <>
          <span className="h-3 w-px bg-border" />
          <LoopHeadline series={series} off={off} onSaved={onSaved} onError={onError} />
        </>
      )}
      <span className="h-3 w-px bg-border" />
      <span className="text-light">
        Promo page:{" "}
        {series.promoAt ? (
          <span className="font-semibold text-ok">on{series.isPublic ? "" : " (admins only until public)"}</span>
        ) : (
          <span className="font-semibold">off</span>
        )}
      </span>
      <button type="button" className="font-semibold text-link hover:underline" disabled={off} onClick={togglePromo}>
        {series.promoAt ? "Switch off" : "Switch on"}
      </button>
      <label className="flex items-center gap-1.5 text-light" title="Once: each visitor sees it one time. Every visit: each time someone comes to the series from elsewhere on the site">
        Shows
        <select
          className="rounded border border-border bg-surface px-1.5 py-1 text-xs text-dark"
          value={series.promoRepeat ? "every" : "once"}
          disabled={off}
          onChange={(e) => setRepeat(e.target.value === "every")}
        >
          <option value="once">once per visitor</option>
          <option value="every">on every visit</option>
        </select>
      </label>
      <Link to={`/s/${series.slug}?promo=${encodeURIComponent(series.slug)}`} className="font-semibold text-link hover:underline">
        Preview
      </Link>
    </div>
  );
}

// The promo film's captions (Series.promoCaptions): a JSON file from whoever
// cut the film, laid over it on the promo page as text timed to the film.
function CaptionsSlot({ series, off, onSaved, onError }) {
  const ask = useAsk();
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const count = series.promoCaptions?.captions?.length || 0;
  const hasIntro = !!series.promoCaptions?.intro;

  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      await api.updateSeries(series.id, { promoCaptions: text });
      onSaved(`Captions for ${series.name}'s promo film saved.`);
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    const ok = await ask({
      title: "Remove the captions?",
      body: "The promo film then plays without words over it.",
      danger: true,
      confirmLabel: "Remove captions",
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.updateSeries(series.id, { promoCaptions: null });
      onSaved(`Captions removed from ${series.name}'s promo film.`);
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="flex items-center gap-1.5 text-light" title="A JSON file with the film's words and their times, shown over the film on the promo page">
      Captions:
      {count || hasIntro ? (
        <span className="font-semibold text-dark">
          {count} line{count === 1 ? "" : "s"}
          {hasIntro ? " + intro" : ""}
        </span>
      ) : null}
      <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={pick} />
      <button type="button" className="font-semibold text-link hover:underline" disabled={off || busy} onClick={() => fileRef.current?.click()}>
        {busy ? "Saving…" : count || hasIntro ? "Replace" : "Upload"}
      </button>
      {(count || hasIntro) && !busy ? (
        <button type="button" className="font-semibold text-link hover:underline" disabled={off} onClick={remove}>
          Remove
        </button>
      ) : null}
    </span>
  );
}

// The headline the event page sets over the loop (Series.promoTagline), saved
// when the field is left. Blank: the card leads with the series name.
function LoopHeadline({ series, off, onSaved, onError }) {
  const [value, setValue] = useState(series.promoTagline || "");
  const [busy, setBusy] = useState(false);
  useEffect(() => setValue(series.promoTagline || ""), [series.promoTagline]);

  async function save() {
    const next = value.replace(/\s+/g, " ").trim();
    if (next === (series.promoTagline || "")) return;
    setBusy(true);
    try {
      await api.updateSeries(series.id, { promoTagline: next });
      onSaved(next ? `Headline over the loop: "${next}".` : "Headline over the loop removed; the card shows the series name.");
    } catch (err) {
      onError(err.message);
      setValue(series.promoTagline || "");
    } finally {
      setBusy(false);
    }
  }

  return (
    <label className="flex items-center gap-1.5 text-light" title="Shown over the main card's loop on the event page, with car, track and start time. Blank = the series name">
      Headline
      <input
        type="text"
        value={value}
        maxLength={60}
        placeholder={series.name}
        disabled={off || busy}
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className="w-56 rounded border border-border bg-surface px-2 py-1 text-xs text-dark"
      />
    </label>
  );
}

// One of a series' two films (kind "promo" or "loop"): upload with a progress
// figure (they run to tens of megabytes), replace, remove.
function FilmSlot({ series, kind, label, url, title, off, onSaved, onError }) {
  const ask = useAsk();
  const fileRef = useRef(null);
  const [progress, setProgress] = useState(null);
  const [busy, setBusy] = useState(false);
  const disabled = off || busy || progress !== null;

  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setProgress(0);
    try {
      await api.uploadSeriesPromoVideo(series.id, file, setProgress, kind);
      onSaved(`${label} uploaded for ${series.name}.`);
    } catch (err) {
      onError(err.message);
    } finally {
      setProgress(null);
    }
  }

  async function remove() {
    if (!(await ask({ title: `Remove ${series.name}'s ${label.toLowerCase()}?`, danger: true, confirmLabel: "Remove" }))) return;
    setBusy(true);
    try {
      await api.clearSeriesPromoVideo(series.id, kind);
      onSaved(`${label} removed from ${series.name}.`);
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <input aria-label={`${label} for ${series.name}`} ref={fileRef} type="file" accept="video/mp4,video/webm" className="hidden" onChange={pick} />
      <span className="text-light">{label}:</span>
      {progress !== null ? (
        <span className="font-semibold text-medium">uploading… {progress}%</span>
      ) : (
        <>
          <button type="button" className="font-semibold text-link hover:underline" disabled={disabled}
            onClick={() => fileRef.current?.click()} title={title}>
            {url ? "Replace" : "Upload"}
          </button>
          {url && (
            <button type="button" className="font-semibold text-light hover:text-link" disabled={disabled} onClick={remove}>
              Remove
            </button>
          )}
        </>
      )}
    </>
  );
}

// --- SERIES ------------------------------------------------------------------
// The level above seasons: several championships (Friday F1, Sunday GT, …) in
// one deployment. The slug (the /s/<slug>/ URL identity) is set once at
// creation and never changes — renaming only touches the display name. The
// series switcher in the NavBar appears automatically once a second series
// exists (private ones only for admins).
function SeriesPanel() {
  const ask = useAsk();
  const { data: series, reload } = useApi(useCallback(() => api.adminSeries(), []));
  const { setSlug } = useSeries();
  const [form, setForm] = useState({ name: "", game: "", accentColor: "", kind: "championship" });
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  // Refetching the NavBar's series list happens via the auth event listeners;
  // nudging it after edits keeps the switcher in sync without a reload.
  const nudge = () => window.dispatchEvent(new Event("nabs-auth"));

  async function create(e) {
    e.preventDefault();
    setBusy(true); setError(null); setMsg(null);
    try {
      const s = await api.createSeries({
        name: form.name.trim(),
        game: form.game.trim() || null,
        accentColor: form.accentColor.trim() || null,
        kind: form.kind,
      });
      setMsg(
        `${s.kind === "event" ? "Special event" : "Series"} "${s.name}" created (URL: /s/${s.slug}). It starts private, so build its seasons and then publish it. Pick it in the bar above to start editing.` +
          (s.kind === "event"
            ? " Give it one season with its race, then use \"Bring the whole league\" on the Drivers tab."
            : "")
      );
      setForm({ name: "", game: "", accentColor: "", kind: "championship" });
      reload(); nudge();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  // Accent colour: saved when the picker closes (blur), matching the team-
  // colour control. "Reset colour" clears it back to the default NABS pink.
  async function saveColor(s, hex) {
    setBusy(true); setError(null); setMsg(null);
    try {
      await api.updateSeries(s.id, { accentColor: hex });
      setMsg(hex ? `${s.name}'s accent colour updated.` : `${s.name} is back to the default NABS pink.`);
      reload(); nudge();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function rename(s) {
    // Still a native prompt: this collects free text rather than a yes/no, and
    // the overlay layer has no input dialog for it yet.
    const name = window.prompt(`New name for "${s.name}" (the URL /s/${s.slug} stays the same):`, s.name);
    if (name === null || !name.trim() || name.trim() === s.name) return;
    setBusy(true); setError(null); setMsg(null);
    try { await api.updateSeries(s.id, { name: name.trim() }); setMsg("Series renamed."); reload(); nudge(); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function togglePublic(s) {
    setBusy(true); setError(null); setMsg(null);
    try {
      await api.updateSeries(s.id, { isPublic: !s.isPublic });
      setMsg(s.isPublic ? `${s.name} is now private and hidden from the public.` : `${s.name} is now public.`);
      reload(); nudge();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  // Championship <-> special event. Only changes where it sits in the
  // switcher and what its standings menu offers; no data moves.
  async function toggleKind(s) {
    const kind = s.kind === "event" ? "championship" : "event";
    setBusy(true); setError(null); setMsg(null);
    try {
      await api.updateSeries(s.id, { kind });
      setMsg(kind === "event" ? `${s.name} is now a special event.` : `${s.name} is now a championship.`);
      reload(); nudge();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function activate(s) {
    setBusy(true); setError(null); setMsg(null);
    try {
      await api.activateSeries(s.id);
      setMsg(`${s.name} is now the primary series. "/" and old links land there.`);
      reload(); nudge();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function move(s, dir) {
    const sorted = [...(series || [])].sort((a, b) => a.order - b.order);
    const i = sorted.findIndex((x) => x.id === s.id);
    const other = sorted[i + dir];
    if (!other) return;
    setBusy(true); setError(null); setMsg(null);
    try {
      await api.updateSeries(s.id, { order: other.order });
      await api.updateSeries(other.id, { order: s.order });
      reload(); nudge();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function remove(s) {
    if (s.seasonCount === 0) {
      if (!(await ask({ title: `Delete the series "${s.name}"?`, danger: true, confirmLabel: "Delete series" }))) return;
    } else {
      const ok = await ask({
        title: `Delete the series "${s.name}"?`,
        body:
          `${s.name} still holds ${s.seasonCount} season(s) with all their teams, drivers and races.\n` +
          `Deleting removes ALL of it (a database backup is made first).`,
        danger: true,
        confirmLabel: "Delete series",
        confirmWith: s.name,
      });
      if (!ok) return;
    }
    setBusy(true); setError(null); setMsg(null);
    try {
      await api.deleteSeries(s.id, s.seasonCount > 0);
      setMsg(`${s.name} deleted${s.seasonCount > 0 ? " (backup created first, see the Health tab)" : ""}.`);
      reload(); nudge();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  const sorted = [...(series || [])].sort((a, b) => a.order - b.order);
  return (
    <div className="card space-y-4 p-5">
      <CardHead eyebrow="Series" title={`Racing series (${sorted.length})`} />
      <p className="text-sm text-light">
        A series is its own championship with its own seasons, teams, drivers and standings. Discord
        login, members and downloads stay shared. With a single series the public site looks exactly
        as before; the switcher in the top bar appears once a second one exists.
      </p>
      <ul className="divide-y divide-border">
        {sorted.map((s, i) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <div className="min-w-0">
              <span className="font-display text-base font-bold text-dark">{s.name}</span>
              {s.isActive && <span className="ml-2 pill bg-emerald-500/15 text-ok">primary</span>}
              {s.kind === "event" && <span className="ml-2 pill bg-brand/15 text-brand">special event</span>}
              {!s.isActive && s.isPublic === false && (
                <span className="ml-2 pill bg-rose-500/15 text-rose-600">private · hidden</span>
              )}
              <div className="text-xs text-light">
                /s/{s.slug} · {s.seasonCount} season{s.seasonCount === 1 ? "" : "s"}{s.game ? ` · ${s.game}` : ""}
              </div>
            </div>
            {/* Wraps. A series row carries up to nine controls (order, colour,
                logo, and five words of admin), which is a comfortable single
                line on a desktop and roughly twice the width of a phone. Without
                the wrap the whole admin page scrolled sideways and Delete sat
                off the right edge where no thumb could reach it. */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              {sorted.length > 1 && (
                <span className="flex items-center gap-1">
                  <button type="button" className="text-light transition hover:text-dark disabled:opacity-30" disabled={busy || i === 0}
                    onClick={() => move(s, -1)} title="Move up in the switcher" aria-label="Move up in the switcher">
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M6 15l6-6 6 6" />
                    </svg>
                  </button>
                  <button type="button" className="text-light transition hover:text-dark disabled:opacity-30" disabled={busy || i === sorted.length - 1}
                    onClick={() => move(s, 1)} title="Move down in the switcher" aria-label="Move down in the switcher">
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                  </button>
                </span>
              )}
              {/* Accent colour — saved when the picker closes (blur), same
                  pattern as a team's colour swatch. */}
              <input
                key={`${s.id}-${s.accentColor || "default"}`}
                aria-label={`Accent colour for ${s.name}`}
                type="color"
                defaultValue={s.accentColor || "#f4afc6"}
                disabled={busy}
                title="Accent colour for this series, click to change"
                onBlur={(e) => {
                  const v = e.target.value;
                  if (v && v.toLowerCase() !== (s.accentColor || "").toLowerCase()) saveColor(s, v);
                }}
                className="h-8 w-10 shrink-0 cursor-pointer rounded-lg border border-border bg-transparent"
              />
              {s.accentColor && (
                <button className="text-xs font-semibold text-light transition hover:text-link" disabled={busy}
                  onClick={() => saveColor(s, null)} title="Back to the default NABS pink">
                  Reset colour
                </button>
              )}
              <SeriesLogo series={s} onSaved={(m) => { setMsg(m); reload(); }} onError={setError} />
              <button className="transition text-xs font-semibold text-link hover:underline" disabled={busy}
                onClick={() => setSlug(s.slug)} title="Point the admin at this series (the bar above follows)">
                Edit this series →
              </button>
              <button className="transition text-xs font-semibold text-link hover:underline" disabled={busy}
                onClick={() => rename(s)}>Rename</button>
              <button className="transition text-xs font-semibold text-link hover:underline" disabled={busy}
                onClick={() => toggleKind(s)}
                title="A special event is a one-off race in a series of its own: it sits under the championships in the switcher">
                {s.kind === "event" ? "Make championship" : "Make special event"}
              </button>
              {!s.isActive && (
                <>
                  <button className="transition text-xs font-semibold text-link hover:underline" disabled={busy}
                    onClick={() => togglePublic(s)}>
                    {s.isPublic ? "Make private" : "Make public"}
                  </button>
                  <button className="transition text-xs font-semibold text-link hover:underline" disabled={busy}
                    onClick={() => activate(s)}>Make primary</button>
                  <button className="text-xs font-semibold text-light transition hover:text-link" disabled={busy}
                    onClick={() => remove(s)}>Delete</button>
                </>
              )}
            </div>
            <SeriesPromo series={s} busy={busy} onSaved={(m) => { setMsg(m); setError(null); reload(); nudge(); }} onError={setError} />
          </li>
        ))}
      </ul>
      <form onSubmit={create} className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <input aria-label="New series name" className="input min-w-44 flex-1" placeholder="New series name (e.g. Sunday GT)" value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        <input aria-label="Game / subtitle (optional)" className="input min-w-44 flex-1" placeholder="Game / subtitle (optional)" value={form.game}
          onChange={(e) => setForm({ ...form, game: e.target.value })} />
        <input
          aria-label="Accent colour"
          type="color"
          value={form.accentColor || "#f4afc6"}
          onChange={(e) => setForm({ ...form, accentColor: e.target.value })}
          title="Accent colour (optional, defaults to NABS pink)"
          className="h-10 w-12 shrink-0 cursor-pointer rounded border border-border bg-transparent"
        />
        <input aria-label="Accent colour hex code" className="input w-28 font-mono" placeholder="#6de0fc" value={form.accentColor}
          onChange={(e) => setForm({ ...form, accentColor: e.target.value })} />
        <select aria-label="Kind of series" className="input w-auto" value={form.kind}
          onChange={(e) => setForm({ ...form, kind: e.target.value })}>
          <option value="championship">Championship</option>
          <option value="event">Special event</option>
        </select>
        <button className="btn-primary" disabled={busy || !form.name.trim()}>
          {form.kind === "event" ? "Create event" : "Create series"}
        </button>
      </form>
      {error && <Notice kind="error">{error}</Notice>}
      {msg && <Notice kind="success">{msg}</Notice>}
    </div>
  );
}

// --- TEAMS -----------------------------------------------------------------
// 3 = a Division 2 team: the second field, racing the same evening on the
// second server with its own standings (backend lib/divisions.js).
const TIER_LABEL = { 0: "Reserve", 1: "Tier 1", 2: "Tier 2", 3: "Division 2" };

// The seat boxes inside a Teams-tab row: every current driver as a filled
// chip, plus dashed "Add driver" slots (two seats for a racing team, one
// rolling slot for the Reserve pool). Clicking a dashed slot opens the same
// driver-database search the Drivers tab uses — the team fixes season and
// tier, so picking a person is all there is to do.
function SeatBoxes({ team, db, rosterNames, onAdded, onError, onRemove, busy, allSeries, onAllSeriesChange }) {
  const [adding, setAdding] = useState(false);
  // The Reserve pool can hold many drivers, so it starts folded to one summary
  // line — expand to see (and edit) the actual entries.
  const [expanded, setExpanded] = useState(false);
  const drivers = team.drivers || [];
  const emptySlots = team.tier === 0 ? 1 : Math.max(0, 2 - drivers.length);

  if (team.tier === 0 && !expanded && drivers.length > 0 && !adding) {
    return (
      <div className="flex min-w-[14rem] flex-[1.4] flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface2/60 px-3 text-sm font-semibold text-medium transition hover:text-dark"
          title={drivers.map((d) => d.name).join(", ")}
        >
          {drivers.length} reserve driver{drivers.length === 1 ? "" : "s"}
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-dashed border-border px-3 text-xs font-semibold text-light transition hover:border-accent/60 hover:text-medium"
        >
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
          Add driver
        </button>
      </div>
    );
  }

  return (
    <div className="flex min-w-[14rem] flex-[1.4] flex-wrap items-center gap-2">
      {drivers.map((d) => (
        <span
          key={d.id}
          className={`inline-flex h-9 min-w-[8rem] flex-1 basis-32 items-center gap-2 rounded-lg border border-border bg-surface2/60 pl-2.5 pr-1 text-sm font-semibold ${
            d.isActive ? "text-dark" : "text-light line-through"
          }`}
          title={
            d.leaving
              ? `${d.name}: drives for ${d.leaving.toTeamName} from round ${d.leaving.fromRound} (recorded transfer)`
              : d.isActive ? d.name : `${d.name} (inactive)`
          }
        >
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: team.color || "#888" }} />
          <span className="truncate">{d.name}</span>
          {d.leaving && (
            <span className="shrink-0 font-mono text-[9px] font-bold uppercase tracking-wider text-brand">
              → R{d.leaving.fromRound}
            </span>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => onRemove(d)}
            title={`Remove ${d.name} from this season (same rules as the Drivers tab: blocked while they have race results, attendance answers are listed for confirmation first)`}
            className="ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-light transition hover:bg-rose-500/10 hover:text-rose-500"
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </span>
      ))}
      {/* Booked to join from a round still ahead (the Transfers tab): shown
          here already so the seat is not filled twice by mistake. */}
      {(team.incoming || []).map((m) => (
        <span
          key={`in-${m.driverId}`}
          className="inline-flex h-9 min-w-[8rem] flex-1 basis-32 items-center gap-2 rounded-lg border border-dashed border-brand/60 pl-2.5 pr-2 text-sm font-semibold text-medium"
          title={`${m.name} joins from ${m.fromTeamName} from round ${m.fromRound} (recorded transfer)`}
        >
          <span className="truncate">{m.name}</span>
          <span className="ml-auto shrink-0 font-mono text-[9px] font-bold uppercase tracking-wider text-brand">from R{m.fromRound}</span>
        </span>
      ))}
      {team.tier === 0 && expanded && drivers.length > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(false)}
          className="transition text-xs font-semibold text-light hover:text-medium"
        >
          Collapse
        </button>
      )}
      {adding ? (
        <div className="min-w-[12rem] flex-1 basis-48">
          <DbSeatSearch
            team={team}
            db={db}
            rosterNames={rosterNames}
            allSeries={allSeries}
            onAllSeriesChange={onAllSeriesChange}
            autoFocus
            placeholder={`Search the driver database…`}
            onAdded={(m) => { setAdding(false); onAdded(m); }}
            onError={onError}
          />
        </div>
      ) : (
        emptySlots > 0 &&
        Array.from({ length: emptySlots }, (_, i) => (
          <button
            key={`slot${i}`}
            type="button"
            onClick={() => setAdding(true)}
            className="inline-flex h-9 min-w-[8rem] flex-1 basis-32 items-center justify-center gap-1.5 rounded-lg border border-dashed border-border text-xs font-semibold text-light transition hover:border-accent/60 hover:text-medium"
            title={`Add a driver to ${team.name} from the driver database (tier comes from the team)`}
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            Add driver
          </button>
        ))
      )}
    </div>
  );
}

// "Bring a team over" — the quick path next to Add team.
//
// Most teams on a new season's grid have raced before, and Add team asks the
// admin to retype the name, invent a globally unique id, pick the tier and the
// colour again, then re-upload a logo the league already has on file. Cloning a
// whole season (Seasons tab) is the opposite problem: it drags in everyone.
// This searches every other season of the series and copies one team across
// with its name, tier, colour and logo intact.
//
// One line per team, not per season it raced (the newest copy, with today's
// logo). With Division 2 on, a switch says which division the copy goes to,
// and this season's own Division 1 teams are on offer for Division 2.
function TeamImport({ seasonId, division2, onImported, onError }) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [into, setInto] = useState(1);
  const div = division2 ? into : null;
  const isHere = (t) => (div ? !!t.here?.[div] : t.here ? !!t.here[t.tier === 3 ? 2 : 1] : !!t.alreadyHere);

  // Debounced so a fast typist does not fire a request per keystroke. Also runs
  // on an empty box: with nothing typed the list is simply "the newest seasons
  // first", which is the common case (last season's grid).
  useEffect(() => {
    if (!seasonId) return;
    let alive = true;
    setLoading(true);
    const t = setTimeout(() => {
      api
        .teamLibrary(seasonId, q.trim())
        .then((r) => alive && setRows(r))
        .catch((e) => alive && onError?.(e.message))
        .finally(() => alive && setLoading(false));
    }, 200);
    return () => { alive = false; clearTimeout(t); };
  }, [q, seasonId]);

  async function bringOver(t) {
    setBusyId(t.id);
    try {
      await api.importTeam(t.id, seasonId, div || undefined);
      onImported?.(t, div);
      // The team we just took now shows as already here, in that division only:
      // bringing over Division 1 McLaren leaves Division 2 McLaren open.
      const d = div || (t.tier === 3 ? 2 : 1);
      setRows((prev) =>
        (prev || []).map((r) => (r.id === t.id ? { ...r, here: { ...(r.here || {}), [d]: true }, alreadyHere: true } : r))
      );
    } catch (e) {
      onError?.(e.message);
    } finally {
      setBusyId(null);
    }
  }

  const list = (rows || []).slice(0, 40);
  return (
    <div className="card space-y-3 p-5">
      <CardHead eyebrow="Teams" title="Bring one over" />
      <p className="-mt-2 text-sm text-light">
        Search every earlier season and copy a team into this one, with its colour and logo.
      </p>
      {division2 && (
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-light">Add to</span>
          <div className="inline-flex rounded-lg border border-border p-0.5" role="group" aria-label="Division the team goes to">
            {[1, 2].map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={into === d}
                onClick={() => setInto(d)}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                  into === d ? "bg-surface2 text-dark" : "text-light hover:text-dark"
                }`}
              >
                Division {d}
              </button>
            ))}
          </div>
        </div>
      )}
      <input
        className="input"
        placeholder="Search past teams, e.g. Mercedes"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label="Search teams from earlier seasons"
      />
      {loading && !rows ? (
        <p className="text-sm text-light">Looking…</p>
      ) : list.length === 0 ? (
        <p className="text-sm text-light">
          {q.trim() ? `No earlier team matches “${q.trim()}”.` : "No other season has teams yet."}
        </p>
      ) : (
        <ul className="-mx-1 max-h-80 divide-y divide-border overflow-y-auto">
          {list.map((t) => (
            <li key={t.id} className="flex items-center gap-3 px-1 py-2">
              <TeamLogo id={t.id} name={t.name} color={t.color} logoUrl={t.logoUrl} size={30} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-dark">{t.name}</span>
                <span className="block truncate font-mono text-[11px] uppercase tracking-wider text-light">
                  {t.seasonName || `Season ${t.seasonNumber}`} · {tierLabel(t.tier)}
                  {t.seasons?.length > 1 && ` · ${t.seasons.length} seasons`}
                </span>
              </span>
              {isHere(t) ? (
                <span className="shrink-0 font-mono text-[11px] uppercase tracking-wider text-light">already here</span>
              ) : (
                <button
                  type="button"
                  className="btn-secondary shrink-0 px-3 py-1.5 text-xs"
                  disabled={busyId === t.id}
                  onClick={() => bringOver(t)}
                >
                  {busyId === t.id ? "Adding…" : "Add"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {rows && rows.length > list.length && (
        <p className="text-xs text-light">Showing the first {list.length} of {rows.length}. Type to narrow it down.</p>
      )}
    </div>
  );
}

// "Volvo Racing is the same team as Volvo". A team page gathers the team's
// seasons and drivers by name, forgiving capitals, spaces and punctuation; a
// team that raced under another name (a sponsor, a rebrand) needs a link to be
// counted as one team. Saved for the whole league (lib/teamLineage.js).
// A name box with the series' team names in a menu under it. A <datalist> was
// the first go, but on an iPhone that is one guess above the keyboard, not a
// list to pick from. Typing still works for a name no season has.
function TeamNamePicker({ names, value, onChange, placeholder, label }) {
  const [open, setOpen] = useState(false);
  const q = value.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const hits = names.filter((n) => n.toLowerCase().replace(/[^a-z0-9]/g, "").includes(q)).slice(0, 30);
  const show = open && hits.length > 0 && !(hits.length === 1 && hits[0] === value);
  return (
    <div className="relative">
      <input
        className="input"
        placeholder={placeholder}
        aria-label={label}
        role="combobox"
        aria-expanded={show}
        aria-autocomplete="list"
        autoComplete="off"
        value={value}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(e) => { onChange(e.target.value); setOpen(true); }}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
      />
      {show && (
        <ul role="listbox" className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-lg border border-border bg-card shadow-xl shadow-ink/10">
          {hits.map((n) => (
            <li key={n} role="option" aria-selected={n === value}>
              <button
                type="button"
                // Keeps the focus in the box, so its blur does not close the
                // menu before the tap lands.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => { onChange(n); setOpen(false); }}
                className="block w-full px-3 py-2.5 text-left text-sm font-semibold text-dark transition hover:bg-surface2"
              >
                {n}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TeamLinks({ onSaved, onError }) {
  const { data, reload } = useApi(useCallback(() => api.teamLinks(), []));
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const links = data?.links || [];
  const suggestions = data?.suggestions || [];

  async function save(next, message) {
    setBusy(true);
    try {
      await api.saveTeamLinks(next);
      onSaved?.(message);
      reload();
      return true;
    } catch (e) {
      onError?.(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(link) {
    const l = { from: link.from.trim(), to: link.to.trim() };
    if (!l.from || !l.to) return;
    if (await save([...links, l], `${l.from} and ${l.to} now count as one team.`)) {
      setFrom("");
      setTo("");
    }
  }

  return (
    <div className="card space-y-3 p-5">
      <CardHead eyebrow="Teams" title="Same team, other name" />
      <p className="-mt-2 text-sm text-light">
        When a team raced under another name, link the two so its team page shows every season and all its drivers.
        Capitals, spaces and punctuation are already ignored.
      </p>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          add({ from, to });
        }}
      >
        <TeamNamePicker names={data?.names || []} placeholder="Other name, e.g. Volvo Racing" label="Other name"
          value={from} onChange={setFrom} />
        <TeamNamePicker names={data?.names || []} placeholder="Is the same team as, e.g. Volvo" label="Is the same team as"
          value={to} onChange={setTo} />
        <button className="btn-primary w-full" disabled={busy || !from.trim() || !to.trim()}>
          {busy ? "Saving…" : "Link as one team"}
        </button>
      </form>
      {suggestions.length > 0 && (
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-light">Might be the same team</p>
          <ul className="-mx-1 divide-y divide-border">
            {suggestions.slice(0, 8).map((s) => (
              <li key={`${s.from}|${s.to}`} className="flex items-center gap-3 px-1 py-2">
                <span className="min-w-0 flex-1 truncate text-sm text-dark">{s.from} → {s.to}</span>
                <button type="button" className="btn-secondary shrink-0 px-3 py-1.5 text-xs" disabled={busy} onClick={() => add(s)}>
                  Link
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {links.length > 0 && (
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-light">Linked</p>
          <ul className="-mx-1 divide-y divide-border">
            {links.map((l) => (
              <li key={`${l.from}|${l.to}`} className="flex items-center gap-3 px-1 py-2">
                <span className="min-w-0 flex-1 truncate text-sm text-dark">{l.from} → {l.to}</span>
                <button
                  type="button"
                  title={`Unlink ${l.from}`}
                  disabled={busy}
                  onClick={() => save(links.filter((x) => x !== l), `${l.from} and ${l.to} are separate teams again.`)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-light transition hover:bg-rose-500/10 hover:text-rose-500"
                >
                  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Teams() {
  const ask = useAsk();
  const { current, seasons } = useSeason();
  const { data: teams, reload } = useApi(useCallback(() => api.teams(), []));
  // The all-time driver database + current roster names feed the seat boxes'
  // search (same source as the Drivers tab). Reserve-pool drivers are NOT
  // hidden: picking one moves their reserve row into the team (sign-ups kept).
  const driverDb = useDriverDb();
  const rosterNames = new Set(
    (teams || [])
      .filter((t) => t.tier !== 0)
      .flatMap((t) => (t.drivers || []).map((d) => d.name.trim().toLowerCase()))
  );
  const [form, setForm] = useState({ id: "", name: "", tier: 2, color: "#888888" });
  const [renaming, setRenaming] = useState(null); // { id, name } while a team is being renamed
  // Teams without a logo that a team of the same name has one for (typed in
  // by hand, mostly the Division 2 copies). Asked again whenever the list loads.
  const [logoMatches, setLogoMatches] = useState([]);
  useEffect(() => {
    if (!current?.id || !teams) return;
    let alive = true;
    api.teamLogoMatches(current.id).then((r) => alive && setLogoMatches(r || [])).catch(() => {});
    return () => { alive = false; };
  }, [teams, current?.id]);
  const division2 = !!current?.division2 || (teams || []).some((t) => t.tier === 3);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // This tab is as long as the grid is, and every notice it writes appears at
  // the very top of it. An admin working on the twelfth team is several screens
  // below that, so a refused colour change, logo upload or deletion looked like
  // the control had simply done nothing. Bring the notice to them instead.
  const noticeRef = useRef(null);
  useEffect(() => {
    if (error) noticeRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [error]);

  async function create(e) {
    e.preventDefault();
    setBusy(true); setError(null); setMsg(null);
    try {
      const made = await api.createTeam({
        id: form.id.trim(), name: form.name.trim(), tier: Number(form.tier), color: form.color,
        seasonId: current?.id,
      });
      setMsg(
        made?.logoFrom
          ? `Team ${made.name} created, with the logo of ${made.logoFrom.name} (Season ${made.logoFrom.seasonNumber}).`
          : `Team ${made?.name || form.name} created.`
      );
      setForm({ id: "", name: "", tier: 2, color: "#888888" });
      reload();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function saveTeam(t, patch) {
    setBusy(true); setError(null); setMsg(null);
    try {
      const saved = await api.updateTeam(t.id, patch);
      // A rename to a name the league knows brings that team's logo along.
      if (saved?.logoFrom) {
        setMsg(`${saved.name} now has the logo of ${saved.logoFrom.name} (Season ${saved.logoFrom.seasonNumber}).`);
      }
      reload();
    }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function fillLogos() {
    setBusy(true); setError(null); setMsg(null);
    try {
      const out = await api.fillTeamLogos(current?.id);
      const n = out?.filled?.length || 0;
      setMsg(n ? `Logo added to ${n} team${n === 1 ? "" : "s"}: ${out.filled.map((f) => f.name).join(", ")}.` : "Nothing to add.");
      reload();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function saveRename() {
    const name = (renaming?.name || "").trim();
    if (!name) return;
    await saveTeam({ id: renaming.id }, { name });
    setRenaming(null);
  }

  async function uploadLogo(t, file) {
    if (!file) return;
    setBusy(true); setError(null); setMsg(null);
    try { await api.uploadTeamLogo(t.id, file); setMsg(`Logo updated for ${t.name}.`); reload(); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  // A refusal has to be readable from where the trash icon was clicked. The
  // error Notice at the top of this tab is several screens up once the team
  // list is long, so on a phone the button looked like it did nothing at all.
  // The notice still records it; the dialog is what the admin actually reads.
  async function refuse(message) {
    setError(message);
    await ask({ title: "This team can't be deleted yet", body: message, alert: true });
  }

  // Same two-step as removing a driver: the server answers with what would go
  // along with the team (its driver-market offers) and we ask before doing it.
  async function remove(t) {
    if (
      !(await ask({
        title: `Delete team "${t.name}"?`,
        body: "This only works if it has no drivers and has never scored. Rounds it sat out on 0 go with it.",
        danger: true,
        confirmLabel: "Delete team",
      }))
    )
      return;
    setBusy(true); setError(null); setMsg(null);
    try {
      await api.deleteTeam(t.id);
      setMsg(`${t.name} deleted.`);
      reload();
    } catch (err) {
      if (
        err.data?.needsConfirm &&
        (await ask({ title: "Delete this team anyway?", body: err.message, danger: true, confirmLabel: "Delete team" }))
      ) {
        try {
          const out = await api.deleteTeam(t.id, true);
          setMsg(
            out.seatOffersRemoved
              ? `${t.name} deleted, along with ${out.seatOffersRemoved} driver-market seat offer(s).`
              : `${t.name} deleted.`
          );
          reload();
        } catch (err2) {
          await refuse(err2.message);
        }
      } else if (!err.data?.needsConfirm) {
        await refuse(err.message);
      }
    } finally {
      setBusy(false);
    }
  }

  // Removing a driver from a seat box — the SAME endpoint and rules as the
  // Drivers tab (blocked with race results; the confirm lists attendance
  // answers and market entries), so both tabs always stay in step.
  async function removeDriver(d) {
    setBusy(true); setError(null); setMsg(null);
    try {
      await api.deleteDriver(d.id);
      setMsg(`${d.name} removed from this season.`);
      reload(); driverDb.reload();
    } catch (err) {
      if (err.data?.needsConfirm) {
        if (await ask({ title: "Remove this driver?", body: err.message, danger: true, confirmLabel: "Remove driver" })) {
          try {
            const out = await api.deleteDriver(d.id, true);
            setMsg(
              out.demoted
                ? `${d.name} moved to the Reserve pool. Their attendance answers are kept.`
                : `${d.name} removed from this season.`
            );
            reload(); driverDb.reload();
          } catch (e2) { setError(e2.message); }
        }
      } else setError(err.message);
    } finally { setBusy(false); }
  }

  // Tier 1 → Tier 2 → Division 2 → Reserve at the very bottom.
  const tierRank = (tier) => (tier === 1 ? 0 : tier === 2 ? 1 : tier === 3 ? 2 : 3);
  const sortedTeams = [...(teams || [])].sort(
    (a, b) => tierRank(a.tier) - tierRank(b.tier) || a.name.localeCompare(b.name)
  );

  // One team line of the roster: logo and name, its seats, then colour, tier,
  // logo and delete.
  const teamRow = (t) => (
      <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3">
        {/* identity — the name is renameable in place (pencil) */}
        <div className="flex min-w-[12rem] flex-1 items-center gap-3">
          <TeamLogo id={t.id} name={t.name} color={t.color} logoUrl={t.logoUrl} size={38} />
          {renaming?.id === t.id ? (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <input
                autoFocus
                aria-label={`New name for ${t.name}`}
                className="input py-1.5 text-sm"
                value={renaming.name}
                onChange={(e) => setRenaming({ id: t.id, name: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") saveRename();
                  if (e.key === "Escape") setRenaming(null);
                }}
              />
              <button className="btn-primary px-3 py-1.5 text-xs" disabled={busy || !renaming.name.trim()} onClick={saveRename}>
                Save
              </button>
              <button className="text-xs font-semibold text-light transition hover:text-dark" onClick={() => setRenaming(null)}>
                Cancel
              </button>
            </div>
          ) : (
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-display text-base font-bold tracking-tight text-dark">{t.name}</span>
                <button
                  title="Rename team"
                  disabled={busy}
                  onClick={() => setRenaming({ id: t.id, name: t.name })}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-light transition hover:bg-surface2 hover:text-dark"
                >
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" />
                  </svg>
                </button>
              </div>
              <div className="flex items-center gap-1.5 text-xs text-light">
                <span className="font-mono">{t.id}</span>
                <span>·</span>
                <span>{t.drivers?.length || 0} drivers</span>
              </div>
            </div>
          )}
        </div>

        {/* seats — filled chips + dashed add-slots with DB search */}
        <SeatBoxes
          team={t}
          db={driverDb.entries}
          allSeries={driverDb.allSeries}
          onAllSeriesChange={driverDb.setAllSeries}
          rosterNames={rosterNames}
          busy={busy}
          onRemove={removeDriver}
          onAdded={(m) => { setMsg(m); setError(null); reload(); driverDb.reload(); }}
          onError={(m) => { setError(m); setMsg(null); }}
        />

        {/* controls */}
        <div className="flex items-center gap-2">
          {/* team colour — saved when the picker closes (blur) */}
          <input
            key={`${t.id}-${t.color}`}
            aria-label={`Team colour for ${t.name}`}
            type="color"
            defaultValue={t.color}
            disabled={busy}
            title="Team colour, click to change"
            onBlur={(e) => {
              const v = e.target.value;
              if (v && v.toLowerCase() !== (t.color || "").toLowerCase()) saveTeam(t, { color: v });
            }}
            className="h-8 w-10 shrink-0 cursor-pointer rounded-lg border border-border bg-transparent"
          />
          <select aria-label={`Tier of ${t.name}`} className="input w-28 py-1.5 text-sm" value={t.tier} disabled={busy}
            onChange={(e) => saveTeam(t, { tier: Number(e.target.value) })}>
            <option value={1}>Tier 1</option>
            <option value={2}>Tier 2</option>
            <option value={3}>Division 2</option>
            <option value={0}>Reserve</option>
          </select>
          <label className="btn-secondary cursor-pointer whitespace-nowrap px-3 py-1.5 text-xs">
            {t.logoUrl ? "Change logo" : "Upload logo"}
            <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden"
              onChange={(e) => uploadLogo(t, e.target.files?.[0])} />
          </label>
          <button title="Delete team" disabled={busy} onClick={() => remove(t)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-light transition hover:bg-rose-500/10 hover:text-rose-500">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" />
            </svg>
          </button>
        </div>
      </li>
  );

  const ofTier = (tier) => sortedTeams.filter((t) => (tier === 0 ? ![1, 2, 3].includes(t.tier) : t.tier === tier));
  const box = (key, title, list) => (list.length ? { key, title, teams: list } : null);
  const rosterParts = [
    { title: division2 ? "Division 1" : null, boxes: [box("t1", "Tier 1", ofTier(1)), box("t2", "Tier 2", ofTier(2))] },
    { title: "Division 2", boxes: [box("d2", "Division 2", ofTier(3))] },
    { title: "No seat", boxes: [box("pool", "Reserve pool", ofTier(0))], reserves: true },
  ]
    .map((p) => ({ ...p, boxes: p.boxes.filter(Boolean) }))
    .filter((p) => p.boxes.length || p.reserves);


  return (
    <div>
      {error && <div ref={noticeRef} className="mb-4"><Notice kind="error">{error}</Notice></div>}
      {msg && <div className="mb-4"><Notice kind="success">{msg}</Notice></div>}
      <div className="grid items-start gap-6 lg:grid-cols-3">
        {/* Left column: the two ways to put a team on the grid — copy an
            existing one, or type a brand-new one. */}
        <div className="space-y-6 lg:col-span-1">
        {/* Add team */}
        <form onSubmit={create} className="card space-y-4 p-5">
          <CardHead eyebrow="Teams" title="Add team" />
          <Field label="Name" required>
            <input className="input" placeholder="e.g. Mercedes" value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </Field>
          <Field
            label="ID (slug)"
            hint="Leave it empty and it is made from the name, like mercedes_s9 or mercedes_d2_s9 for Division 2. Only the site uses it, nobody sees it."
          >
            <input className="input" placeholder="made from the name" value={form.id}
              onChange={(e) => setForm({ ...form, id: e.target.value })} />
          </Field>
          <Field label="Tier" hint="Division 2 teams race on the second server and have their own standings. Two teams may share a name (one per division), the ID must differ.">
            <select className="input" value={form.tier} onChange={(e) => setForm({ ...form, tier: e.target.value })}>
              <option value={1}>Tier 1</option>
              <option value={2}>Tier 2</option>
              <option value={3}>Division 2</option>
              <option value={0}>Reserve</option>
            </select>
          </Field>
          <Field label="Colour">
            {({ id }) => (
              <div className="flex items-center gap-2">
                <input aria-label="Colour picker" className="h-10 w-12 shrink-0 cursor-pointer rounded border border-border bg-transparent" type="color"
                  value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} />
                <input id={id} className="input font-mono" value={form.color}
                  onChange={(e) => setForm({ ...form, color: e.target.value })} />
              </div>
            )}
          </Field>
          <button className="btn-primary w-full" disabled={busy}>{busy ? "Saving…" : "Create team"}</button>
          <p className="text-xs text-light">
            A team the league has raced with before gets its logo by name, and its colour if you leave the grey. A new one gets its logo from the list after creating it.
          </p>
        </form>
        </div>

        {/* Same column as Add team: reach for this first when the team has
            raced before, and only type a new one in when it genuinely is new. */}
        <TeamImport
          seasonId={current?.id}
          division2={division2}
          onImported={(t, div) => {
            setError(null);
            setMsg(`${t.name} added to ${div ? `Division ${div}` : current?.name || "this season"}.`);
            reload();
          }}
          onError={(m) => { setMsg(null); setError(m); }}
        />

        <TeamLinks
          onSaved={(m) => { setError(null); setMsg(m); }}
          onError={(m) => { setMsg(null); setError(m); }}
        />

        {/* Roster */}
        <div className="card p-5 lg:col-span-2">
          <CardHead eyebrow="Roster" title={`Teams (${(teams || []).length})`} />
          {logoMatches.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-surface2 px-3 py-2.5">
              <p className="min-w-0 flex-1 text-sm text-medium">
                {logoMatches.length === 1 ? "1 team has" : `${logoMatches.length} teams have`} no logo, but the league has one under the same name:{" "}
                <span className="font-semibold text-dark">
                  {logoMatches.map((m) => teamLabel({ name: m.name, tier: m.tier })).join(", ")}
                </span>
              </p>
              <button type="button" className="btn-secondary shrink-0 px-3 py-1.5 text-xs" disabled={busy} onClick={fillLogos}>
                Use those logos
              </button>
            </div>
          )}
          {/* Split like the season guide: Division 1 (Tier 1, Tier 2),
              Division 2, then the Reserve pool, each in a box of its own. */}
          <div className="mt-3 space-y-3">
            {rosterParts.map((part) => (
              <Fragment key={part.title}>
                {part.title && <RosterPartHead>{part.title}</RosterPartHead>}
                {part.boxes.map((b) => (
                  <section key={b.key} className="overflow-hidden rounded-xl border border-border bg-surface/40">
                    <header className="flex flex-wrap items-baseline gap-x-2 border-b border-border bg-surface2/50 px-3 py-2">
                      <span className="font-semibold text-dark">{b.title}</span>
                      <span className="ml-auto text-xs text-light">
                        {b.teams.length} team{b.teams.length === 1 ? "" : "s"} ·{" "}
                        {b.teams.reduce((n, t) => n + (t.drivers?.length || 0), 0)} drivers
                      </span>
                    </header>
                    <ul className="divide-y divide-border px-3">{b.teams.map(teamRow)}</ul>
                  </section>
                ))}
                {part.reserves && current && (
                  <ReserveCarryOver
                    target={current}
                    seasons={seasons}
                    onDone={(m) => { setError(null); setMsg(m); reload(); driverDb.reload(); }}
                    onError={(m) => { setMsg(null); setError(m); }}
                  />
                )}
              </Fragment>
            ))}
            {(teams || []).length === 0 && <p className="py-3 text-sm text-light">No teams in this season yet.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}

// "Bring last season's reserves": for a season that is already set up. The
// season guide does this while a season is being made; once the grid stands
// and the Reserve pool is still empty, this fills it from an earlier season,
// only with people who drove at least so many rounds there. Same server path
// as the guide (carry-over, everyone "to reserve"): person-linked rows, and
// whoever is on this season's roster already is left alone.
function ReserveCarryOver({ target, seasons, onDone, onError }) {
  const earlier = (seasons || [])
    .filter((s) => s.id !== target?.id && (s.number ?? 0) < (target?.number ?? 0))
    .sort((a, b) => (b.number ?? 0) - (a.number ?? 0));
  const [fromId, setFromId] = useState(null);
  const from = earlier.find((s) => s.id === fromId) || earlier[0] || null;
  const [minStarts, setMinStarts] = useState(2);
  const [withSeated, setWithSeated] = useState(false);
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [stamp, setStamp] = useState(0);

  useEffect(() => {
    if (!target?.id || !from?.id) return;
    let alive = true;
    setData(null);
    api
      .carryOverPreview(target.id, from.id)
      .then((r) => alive && setData(r))
      .catch((e) => alive && onError?.(e.message));
    return () => { alive = false; };
  }, [target?.id, from?.id, stamp]);

  if (!from) return null;
  const people = (data?.teams || []).flatMap((t) => t.people || []);
  const min = Math.max(0, Number(minStarts) || 0);
  const list = people
    .filter((p) => !p.already && (!p.seat || withSeated) && p.starts >= min)
    .sort((a, b) => b.starts - a.starts || a.name.localeCompare(b.name));
  const here = people.filter((p) => p.already && !p.seat).length;

  async function add() {
    setBusy(true);
    try {
      const out = await api.carryOver(target.id, from.id, list.map((p) => ({ driverId: p.driverId, to: "reserve" })));
      const n = out?.driversCreated ?? out?.drivers?.length ?? list.length;
      onDone?.(`${n} reserve${n === 1 ? "" : "s"} added to the Reserve pool from ${from.name || `Season ${from.number}`}.`);
      setStamp((x) => x + 1);
    } catch (e) {
      onError?.(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface/40">
      <header className="flex flex-wrap items-baseline gap-x-2 border-b border-border bg-surface2/50 px-3 py-2">
        <span className="font-semibold text-dark">Bring last season's reserves</span>
        <span className="ml-auto text-xs text-light">into the Reserve pool</span>
      </header>
      <div className="space-y-3 px-3 py-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-medium">
          <span>Reserves of</span>
          <select
            aria-label="Season to take the reserves from"
            className="input w-auto py-1.5 text-sm"
            value={from.id}
            onChange={(e) => setFromId(e.target.value)}
          >
            {earlier.map((s) => (
              <option key={s.id} value={s.id}>{s.name || `Season ${s.number}`}</option>
            ))}
          </select>
          <span>with at least</span>
          <input
            aria-label="Least number of races driven"
            type="number"
            min={0}
            className="input w-20 py-1.5 text-sm"
            value={minStarts}
            onChange={(e) => setMinStarts(e.target.value)}
          />
          <span>races</span>
        </div>
        <label className="flex items-center gap-2 text-sm text-medium">
          <input type="checkbox" checked={withSeated} onChange={(e) => setWithSeated(e.target.checked)} />
          Also drivers who had a seat there and are not in this season yet
        </label>
        {!data ? (
          <p className="text-sm text-light">Looking…</p>
        ) : list.length === 0 ? (
          <p className="text-sm text-light">
            Nobody left to add with {min} race{min === 1 ? "" : "s"} or more.
            {here > 0 && ` ${here} of its reserves are in this season already.`}
          </p>
        ) : (
          <>
            <ul className="flex flex-wrap gap-1.5">
              {list.map((p) => (
                <li key={p.driverId} className="rounded-md border border-border px-2 py-1 text-xs text-dark">
                  {p.name} <span className="text-light">· {p.starts} race{p.starts === 1 ? "" : "s"}{p.seat ? ` · was ${p.teamName}` : ""}</span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="btn-primary px-4 py-2 text-sm" disabled={busy} onClick={add}>
                {busy ? "Adding…" : `Add ${list.length} to the Reserve pool`}
              </button>
              {here > 0 && <span className="text-xs text-light">{here} already here, left as they are.</span>}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

// A part of the Teams roster ("Division 1", "Division 2", "No seat"), styled
// like the parts of the season guide.
function RosterPartHead({ children }) {
  return <h3 className="pt-2 font-display text-base font-black uppercase tracking-wide text-dark">{children}</h3>;
}

// --- CHANGE PIN ------------------------------------------------------------
function ChangePin() {
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setMsg(null);
    setError(null);
    if (pin.length < 4) return setError("PIN must be at least 4 characters.");
    if (pin !== confirm) return setError("PINs do not match.");
    setBusy(true);
    try {
      await api.changePin(pin);
      setMsg("PIN updated.");
      setPin("");
      setConfirm("");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card max-w-sm space-y-4 p-6">
      <CardHead eyebrow="Security" title="Change admin PIN" />
      <input type="password" aria-label="New PIN" className="input" placeholder="New PIN" value={pin} onChange={(e) => setPin(e.target.value)} />
      <input type="password" aria-label="Confirm new PIN" className="input" placeholder="Confirm new PIN" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      {error && <Notice kind="error">{error}</Notice>}
      {msg && <Notice kind="success">{msg}</Notice>}
      <button className="btn-primary w-full" disabled={busy}>
        {busy ? "Saving…" : "Update PIN"}
      </button>
    </form>
  );
}
