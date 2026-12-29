import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import SlidingTabs from "../components/SlidingTabs.jsx";
import { openFeedback } from "../components/FeedbackWidget.jsx";
import { REPORTS_OPEN_TO_MEMBERS } from "../reportsAccess.js";
import SettingsSections from "../components/SettingsSections.jsx";
import { CockpitPanels, COCKPIT_TABS } from "./Cockpit.jsx";
import { profileNav, sectionKeys } from "./profileNav.mjs";
import ProfileNav from "../components/ProfileNav.jsx";
import Tools from "./Tools.jsx";
import { api, rememberInviter, storedInviter } from "../api/client.js";
import { useApi } from "../hooks/useApi.js";
import { useAuth, getUserToken, saveUser, adoptDriver } from "../hooks/useAuth.js";
import { useAdminAttention } from "../hooks/useAdminAttention.js";
import { useDiscordLogin } from "../hooks/useDiscordLogin.js";
import { Spinner, ErrorBox, PageHeader, DriverAvatar, TierBadge, CardBar, Field, Notice } from "../components/ui.jsx";
import Flag from "../components/Flag.jsx";
import TeamLogo from "../components/TeamLogo.jsx";
import { COUNTRIES } from "../data/countries.js";
import { SocialIcon, SOCIAL_META, useSocial } from "../components/SocialLinks.jsx";
import RatingCard from "../components/RatingCard.jsx";
import DriverProfile from "./DriverProfile.jsx";
import MyRating from "./MyRating.jsx";
import DriverCareer from "./DriverCareer.jsx";
import Tokens from "./Tokens.jsx";
import { useTokenBalance } from "../hooks/useTokenBalance.js";
import { NO_VALUE } from "../utils/format.js";
import { useSeries } from "../context/SeriesContext.jsx";
import { pickedLeague } from "./viewedLeague.mjs";
import { useRaceControlAccess } from "../components/RaceControl.jsx";
import WidgetsSection from "../components/WidgetsSection.jsx";
import { useWidgetsPage } from "../hooks/useWidgetsPage.js";

// The public profile shows at most this many stat tiles.
const MAX_TILES = 9;

// The platforms a driver can self-link (Discord is their login identity, not a
// link). Pulled from the shared SOCIAL_META so icons/labels stay in sync.
// Patreon is a LEAGUE link (footer / Live page), not a per-driver platform.
const SOCIAL_FIELDS = SOCIAL_META.filter((m) => m.key !== "discord" && m.key !== "patreon");
const SOCIAL_PLACEHOLDER = {
  twitch: "https://twitch.tv/yourname",
  youtube: "https://youtube.com/@yourname",
  instagram: "https://instagram.com/yourname",
  tiktok: "https://tiktok.com/@yourname",
  x: "https://x.com/yourname",
};

// The stat tiles of the public profile page — the driver picks which ones
// show. Keys match the backend's PROFILE_TILE_KEYS; the first six are the
// classic default set. Tiles marked `telemetry` only render on the public
// profile when the season actually has that data.
const PROFILE_TILES = [
  { key: "wins", label: "Wins" },
  { key: "podiums", label: "Podiums" },
  { key: "bestFinish", label: "Best Finish" },
  { key: "avgFinish", label: "Avg Finish" },
  { key: "poles", label: "Poles" },
  { key: "gained", label: "Places Gained" },
  { key: "top5", label: "Top 5s" },
  { key: "top10", label: "Top 10s" },
  { key: "pointsFinishes", label: "In the Points" },
  { key: "dnf", label: "DNFs" },
  { key: "avgGrid", label: "Avg Grid" },
  { key: "fastestLap", label: "Fastest Laps" },
  { key: "sprintWins", label: "Sprint Wins" },
  { key: "sprintPodiums", label: "Sprint Podiums" },
  { key: "overtakes", label: "Overtakes", telemetry: true },
  { key: "lapsLed", label: "Laps Led", telemetry: true },
  { key: "contacts", label: "Contacts", telemetry: true },
  { key: "consistency", label: "Consistency", telemetry: true },
  { key: "penalties", label: "Penalty Time" },
];
const DEFAULT_TILE_KEYS = PROFILE_TILES.slice(0, 6).map((t) => t.key);

// Tidy a { platform: value } map into full URLs: drop blanks, and prefix a bare
// host (e.g. "twitch.tv/foo") with https:// so the backend accepts it.
function normalizeSocials(map) {
  const out = {};
  for (const [k, raw] of Object.entries(map)) {
    const v = (raw || "").trim();
    if (!v) continue;
    out[k] = /^https?:\/\//i.test(v) ? v : `https://${v}`;
  }
  return out;
}

// ---------------------------------------------------------------------------
// /profile — login when logged out, the driver's own editable profile when in.
// Replaces the old Sign-Up page (RSVP + Driver Market moved to /races).
// ---------------------------------------------------------------------------

// The Steam connection, shown to newcomers on the welcome screen and to drivers
// who already have a profile (theirs may be missing or wrong: an id is only
// captured automatically once they have actually raced).
function SteamLinkCard({ steam, onChanged, demo = false, newcomer = false }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function connect() {
    if (demo) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.steamLinkStart();
      window.location.href = res.url;
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  async function disconnect() {
    if (demo) return;
    setBusy(true);
    setError(null);
    try {
      await api.steamUnlink();
      onChanged?.();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card p-5">
      <div className="flex items-start gap-4">
        <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1b2838] text-[#66c0f4]">
          <SocialIcon name="steam" className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-base font-extrabold uppercase tracking-tight text-dark">
            Connect your Steam account
          </h3>
          <p className="mt-1 text-sm leading-relaxed text-medium">
            We import race results straight out of Assetto Corsa, and the game identifies you by your Steam
            account, not by your name. Connect it once and your results are added to your profile
            automatically.
            {newcomer && " Raced with us before? This also finds your old driver, with all your results."}
          </p>
          {error && <p className="mt-2 text-sm font-semibold text-rose-500">{error}</p>}
          {steam?.linked ? (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-wider text-ok">
                <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20 6L9 17l-5-5" />
                </svg>
                Connected
              </span>
              {steam.id && (
                <a
                  className="transition font-mono text-[11px] text-light hover:text-link hover:underline"
                  href={`https://steamcommunity.com/profiles/${steam.id}`}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  {steam.id}
                </a>
              )}
              <button className="transition text-xs font-semibold text-light hover:text-medium hover:underline" disabled={busy} onClick={disconnect}>
                Disconnect
              </button>
            </div>
          ) : (
            <button className="btn-primary mt-3 inline-flex items-center gap-2" disabled={busy} onClick={connect}>
              <SocialIcon name="steam" className="h-4 w-4" />
              {busy ? "Opening Steam…" : "Sign in through Steam"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// The banner after coming back from Steam, shared by both profile states.
// Returns the message and clears the parameter, so a refresh does not repeat it.
function useSteamResult(onDone) {
  const [params, setParams] = useSearchParams();
  const [note, setNote] = useState(null);
  const result = params.get("steam");
  useEffect(() => {
    if (!result) return;
    if (result === "ok") setNote("Steam account connected. Your results will be matched to you automatically.");
    else if (result === "carried")
      setNote(
        "Steam account connected, but a different Steam account is already stored on your driver entry. An admin needs to look at that one."
      );
    else if (result === "cancelled") setNote("Steam sign-in was cancelled. Nothing was saved.");
    // "found" (a returning driver recognised by Steam) is the profile's to say
    // and to tidy away (MyProfile), so it is left in the address here.
    if (result === "found") return;
    setParams({}, { replace: true });
    onDone?.();
    // onDone is a refetch; re-running on its identity would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, setParams]);
  return note;
}

// The screen a brand-new login lands on: signed in, but not on any roster yet.
//
// Two things they can do here:
//   1. Link their Steam account. Race results come out of Assetto Corsa
//      identified by SteamID64, so a linked account means their very first race
//      lands on their name automatically instead of on a fuzzy name match.
//   2. Join. One press makes them a reserve driver of the league they are
//      looking at (lib/newcomers.js on the server), and this page turns into
//      their driver profile. The admins look over new drivers afterwards.
//      Answering a race on the Attendance page does the same, but that page is
//      hidden from the menu whenever no sign-up window is open, so in the
//      off-season, exactly when newcomers arrive, this is the way in.
//
// Somebody the admins turned away once does not get Join back. They can still
// raise a hand ("I want to race"), which lands in the admin's Members tab.
function NewMemberWelcome({ me, reload, logout, demo = false }) {
  const social = useSocial();
  // `demo` shows the screen without a session (dev only, see the Profile route
  // below), so it must not ask for anything a signed-out visitor can't have.
  const request = useApi(
    useCallback(
      () =>
        demo
          ? Promise.resolve({ pending: me.demoPending || false, canJoin: !me.demoTurnedAway, turnedAway: !!me.demoTurnedAway })
          : api.myRaceRequest(),
      [demo, me.demoPending, me.demoTurnedAway]
    )
  );
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const note = useSteamResult(reload);
  const [, setSearch] = useSearchParams();

  async function join() {
    if (demo) return;
    setBusy("join");
    setError(null);
    try {
      const res = await api.joinLeague();
      adoptDriver(res);
      // /api/me now answers with the driver, and this screen gives way to it.
      // A returning driver (their proved Steam account led to their old
      // entry) is told so by the profile, the same way as coming back from
      // Steam; useSteamResult above reloads on that marker.
      if (res?.recognised) setSearch({ steam: "found", as: res.driverName || "" }, { replace: true });
      reload?.();
    } catch (e) {
      setError(e.message);
      setBusy(null);
    }
  }

  async function raiseHand() {
    if (demo) return;
    setBusy("hand");
    setError(null);
    try {
      await api.requestRace();
      request.reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  }

  const pending = !!request.data?.pending;
  const canJoin = !!request.data?.canJoin;

  return (
    <div className="content-in">
      <PageHeader
        eyebrow="Welcome"
        title={me.discordName || "Welcome"}
        subtitle="You're signed in, but you're not on a race roster yet. Two things get you started."
      />
      <div className="mx-auto max-w-xl space-y-4">
        {error && <ErrorBox message={error} />}
        {note && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm font-semibold text-ok">
            {note}
          </div>
        )}

        {/* Step 1: Steam. Stated in terms of what it does for THEM. */}
        <SteamLinkCard steam={me.steam} onChanged={reload} demo={demo} newcomer={!!request.data?.canJoin} />

        {/* Step 2: join, or (turned away once) ask. Nothing until the account
            has been looked up, so neither flashes past for the other. */}
        {request.error && !request.data && (
          <div className="card p-5 text-sm leading-relaxed text-medium">
            We couldn&rsquo;t check your account just now. Reload the page to join.
          </div>
        )}
        {request.data && (
        <div className="card p-5">
          <div className="flex items-start gap-4">
            <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand/15 text-brand">
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {/* A person with a plus to join, the old padlock to ask. */}
                {canJoin ? (
                  <path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM19 8v6M22 11h-6" />
                ) : (
                  <path d="M7 11V7a5 5 0 0110 0v4M5 11h14l-1 9H6z" />
                )}
              </svg>
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="font-display text-base font-extrabold uppercase tracking-tight text-dark">
                {canJoin ? "Join the league" : "Ask for a seat"}
              </h3>
              {canJoin ? (
                <>
                  <p className="mt-1 text-sm leading-relaxed text-medium">
                    You go on the reserve list straight away and can sign up for races. This page then becomes
                    your driver profile. The admins look over new drivers and can still take you off.
                  </p>
                  <button className="btn-primary mt-3" disabled={busy === "join"} onClick={join}>
                    {busy === "join" ? "Joining…" : "Join as a reserve"}
                  </button>
                </>
              ) : pending ? (
                <p className="mt-1 text-sm leading-relaxed text-medium">
                  <span className="font-semibold text-ok">Your request is in.</span> An admin will get
                  back to you. Once you are set up, this page becomes your driver profile, with your card,
                  your stats and the sign-ups for each race.
                </p>
              ) : (
                <>
                  <p className="mt-1 text-sm leading-relaxed text-medium">
                    The admins haven&rsquo;t put you on the roster. Ask for a seat and they&rsquo;ll get back
                    to you.
                  </p>
                  <button className="btn-primary mt-3" disabled={busy === "hand"} onClick={raiseHand}>
                    {busy === "hand" ? "Sending…" : "I want to race"}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
        )}

        {/* Where the league actually talks. For a newcomer this is the useful
            next click, and it was missing from the old dead end entirely. */}
        {social.data?.discord && (
          <a
            href={social.data.discord}
            target="_blank"
            rel="noreferrer noopener"
            className="card flex items-center gap-4 p-5 transition hover:border-brand/40"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#5865F2]/15 text-[#5865F2]">
              <SocialIcon name="discord" className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block font-display text-base font-extrabold uppercase tracking-tight text-dark">
                Say hello on Discord
              </span>
              <span className="mt-1 block text-sm text-medium">
                Race nights, seat offers and everything else happen there.
              </span>
            </span>
          </a>
        )}

        <div className="flex items-center justify-between pt-1">
          <span className="font-mono text-[11px] uppercase tracking-wider text-faint">
            Signed in as {me.discordName}
          </span>
          <button className="transition text-xs font-semibold text-light hover:text-medium hover:underline" onClick={logout}>
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}

function DiscordLogin() {
  const { enabled, loading, start } = useDiscordLogin();
  // Who invited them, typed before the jump to Discord and handed in with the
  // login (rememberInviter). Optional: most sign-ins are members coming back.
  const [invitedBy, setInvitedBy] = useState(() => storedInviter() || "");
  return (
    <div className="content-in">
      <PageHeader
        eyebrow="Members"
        title="Sign in"
        subtitle="Sign in with your Discord account to manage your driver profile, set your attendance for races, and use the Driver Market."
      />
      <div className="mx-auto max-w-md">
        <div className="card flex flex-col items-center gap-5 p-8 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#5865F2]/15 text-[#5865F2]">
            <SocialIcon name="discord" className="h-7 w-7" />
          </span>
          <div>
            <h2 className="font-display text-xl font-extrabold uppercase tracking-tight text-dark">
              Sign in with Discord
            </h2>
            <p className="mt-1.5 text-sm text-light">
              We only read your Discord name and avatar to link you to your driver.
            </p>
          </div>
          {loading ? (
            <span className="text-sm text-light">…</span>
          ) : enabled ? (
            <>
              <label className="w-full text-left">
                <span className="text-xs font-semibold text-medium">Who invited you? (optional, new members only)</span>
                <input
                  className="input mt-1 w-full"
                  placeholder="Their name or code"
                  maxLength={64}
                  value={invitedBy}
                  onChange={(e) => setInvitedBy(e.target.value)}
                />
              </label>
              <button
                onClick={() => {
                  rememberInviter(invitedBy);
                  start();
                }}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#5865F2] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#4752c4]"
              >
                <SocialIcon name="discord" className="h-5 w-5" />
                Continue with Discord
              </button>
            </>
          ) : (
            <p className="text-sm text-medium">Discord login is not configured yet.</p>
          )}
        </div>
        {/* Unobtrusive admin entry (moved out of the main nav). */}
        <div className="mt-3 text-right">
          <Link to="/admin" className="text-xs font-medium text-faint transition hover:text-light">
            Admin login
          </Link>
        </div>
      </div>
    </div>
  );
}


// `leagues` = the person's profile row per league (api.myLeagues) and `scope`
// which of them is being edited: "all" (the default — the edit is the person's
// and lands in every league) or one league's driverId (that league's profile
// on its own, for a member who wants a different number, picture or bio
// there). The parent keys this component on the scope, so the form starts
// again from the chosen row's saved values. `target` is the row id the API
// calls carry, null for "all".
function ProfileEditor({ me, onDraftChange, leagues = [], scope = "all", onScope, onSaved, leagueName = null }) {
  const fileRef = useRef(null);
  const target = scope === "all" ? null : scope;
  const multiLeague = leagues.length > 1;
  const [photoUrl, setPhotoUrl] = useState(me.photoUrl);
  const [hasCustomPhoto, setHasCustomPhoto] = useState(me.hasCustomPhoto);
  const [name, setName] = useState(me.name);
  const [number, setNumber] = useState(me.number ?? "");
  const [country, setCountry] = useState(me.country || "");
  const [bio, setBio] = useState(me.bio || "");
  const [socials, setSocials] = useState(me.socials || {});
  // null/absent from the API means "the classic six" — expand so those toggles
  // start checked and the extra tiles start off.
  const [tiles, setTiles] = useState(me.profileTiles || DEFAULT_TILE_KEYS);

  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [savedAt, setSavedAt] = useState(null);

  // A small read-only preview of the rating card lives here; ALL card editing
  // (edition, picture, framing, animation) moved to the dedicated /profile/card
  // page. The rating only exists once the driver has raced (safety-car drivers
  // always get their card).
  const ratingRes = useApi(useCallback(() => api.driverRating(me.driverId).catch(() => null), [me.driverId]));

  const color = me.team?.color || "#888";

  // Report the current (unsaved) edits upward — the page's live preview of the
  // public profile renders from this draft. Card fields aren't edited here, so
  // the preview reads them from the saved profile (see MyProfile).
  useEffect(() => {
    onDraftChange?.({ name, number, country, bio, socials, tiles, photoUrl });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, number, country, bio, socials, tiles, photoUrl]);

  async function onPickFile(e) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-picking the same file
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const res = await api.uploadMyPhoto(file, target);
      setPhotoUrl(res.photoUrl);
      setHasCustomPhoto(true);
      onSaved?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  }

  async function resetPhoto() {
    setError(null);
    setUploading(true);
    try {
      const res = await api.clearMyPhoto(target);
      setPhotoUrl(res.photoUrl);
      setHasCustomPhoto(false);
      onSaved?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    setError(null);
    setSaving(true);
    try {
      const cleanedSocials = normalizeSocials(socials);
      await api.updateMyProfile({ name: name.trim(), number, bio, socials: cleanedSocials }, target);
      await api.setMyCountry(country, target);
      await api.setMyTiles(tiles, target);
      // Keep the nav chip / stored identity in sync with the new display name —
      // only when the edit reached the login's own row (every league, or that
      // league on its own).
      const token = getUserToken();
      const stored = (() => {
        try { return JSON.parse(localStorage.getItem("nabs_user") || "null"); } catch { return null; }
      })();
      if (token && stored && me.isActing !== false) {
        saveUser(token, { ...stored, driverName: name.trim(), avatarUrl: photoUrl });
      }
      setSavedAt(Date.now());
      onSaved?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card overflow-hidden">
      {/* On a phone the section menu right above already says "Edit Profile" */}
      <CardBar title="Edit your profile" className="hidden sm:block" />
      <div className="cascade cascade-auto space-y-6 p-4 sm:p-6">
        {error && <ErrorBox message={error} />}

        {/* Which league the edit is for. Hidden for a person who races in one
            league only: then there is nothing to choose. */}
        {multiLeague && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface2/50 px-4 py-3">
            <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-light">Applies to</span>
            <SlidingTabs
              items={[
                { key: "all", label: "Every league" },
                ...leagues.map((l) => ({ key: l.driverId, label: l.seriesName || l.seasonName || "League" })),
              ]}
              value={scope}
              onChange={(key) => onScope?.(key)}
              // The scroll belongs ON the bar, not around it: SlidingTabs
              // centres the active pill only when its own wrapper scrolls, and
              // this one had no scroller at all — inside a card that clips, a
              // third league was simply unreachable.
              wrapClassName="scrollbar-slim flex min-w-0 max-w-full flex-nowrap overflow-x-auto rounded-xl border border-border bg-card p-1"
              btnClassName="whitespace-nowrap px-3 py-1.5 text-[13px]"
            />
            <span className="basis-full text-xs text-light sm:basis-auto sm:flex-1">
              {scope === "all"
                ? `Saves go to your profile in every league you race in${leagueName ? `, starting from what ${leagueName} has` : ""}.`
                : `Only your ${leagues.find((l) => l.driverId === scope)?.seriesName || "selected league"} profile changes; the other leagues keep what they have.`}
            </span>
          </div>
        )}

        {/* Identity & fields (left) beside the driver card (right, lg+): one
            compact block instead of the old stacked photo row + card + form. */}
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_332px]">
          <div className="min-w-0 space-y-5">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
              {/* avatar with the upload button riding on it */}
              <div className="flex shrink-0 flex-col items-center gap-2 self-center sm:self-start">
                <div className="relative">
                  <DriverAvatar name={name} photoUrl={photoUrl} color={color} size={96} className="text-3xl" />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    disabled={uploading}
                    title="Upload a new picture · PNG, JPG, WEBP or GIF, up to 8 MB"
                    aria-label="Upload a new picture"
                    className="absolute -bottom-1 -right-1 flex h-9 w-9 items-center justify-center rounded-full bg-brand text-ink shadow-md ring-2 ring-card transition hover:brightness-105"
                  >
                    {uploading ? (
                      <span className="h-4 w-4 animate-spin rounded-full border-2 border-ink/30 border-t-ink" />
                    ) : (
                      <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M4 8h3l2-3h6l2 3h3a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1z" />
                        <circle cx="12" cy="13.5" r="3.5" />
                      </svg>
                    )}
                  </button>
                </div>
                {hasCustomPhoto && (
                  <button
                    type="button"
                    onClick={resetPhoto}
                    disabled={uploading}
                    className="text-xs font-semibold text-light transition hover:text-dark"
                  >
                    Use Discord picture
                  </button>
                )}
                <input ref={fileRef} type="file" aria-label="Choose a profile picture" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={onPickFile} />
              </div>

              <div className="grid min-w-0 flex-1 gap-4 sm:grid-cols-2">
                <Field label="Display name" hint="Shown across the site, including the standings.">
                  <input
                    className="input"
                    value={name}
                    maxLength={40}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your name"
                  />
                </Field>
                <Field label="Racing number" hint="Optional, 0 to 999.">
                  <input
                    className="input"
                    type="number"
                    min={0}
                    max={999}
                    value={number}
                    onChange={(e) => setNumber(e.target.value)}
                    placeholder={NO_VALUE}
                  />
                </Field>
                {/* The function form, because the child here is a ROW (flag +
                    select) rather than the control itself: Field puts the
                    generated id on whatever it is handed, and on a wrapper that
                    leaves the label pointing at a div. */}
                <Field label="Country">
                  {(fieldProps) => (
                  <div className="flex items-center gap-2.5">
                    <Flag code={country} w={22} h={16} />
                    <select {...fieldProps} className="input" value={country} onChange={(e) => setCountry(e.target.value)}>
                      <option value="">Not set</option>
                      {COUNTRIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  )}
                </Field>
                <Field label="About me" hint={`${bio.length}/300`}>
                  <textarea
                    className="input min-h-[74px] resize-y"
                    value={bio}
                    maxLength={300}
                    onChange={(e) => setBio(e.target.value)}
                    placeholder="A short line about yourself (optional)."
                  />
                </Field>
              </div>
            </div>

            {/* fixed identity — not editable here: team, tier, Discord login */}
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-light">
              {me.team && (
                <span className="flex items-center gap-2">
                  <TeamLogo id={me.team.id} name={me.team.name} color={color} logoUrl={me.team.logoUrl} size={18} />
                  <span className="font-display text-sm font-bold uppercase tracking-tight text-medium">{me.team.name}</span>
                </span>
              )}
              <TierBadge tier={me.tier} />
              <span className="text-faint">·</span>
              <span>{me.discordName}</span>
            </div>

            {/* Social links — optional, shown on the public driver profile. */}
            <div className="border-t border-border pt-5">
              <div className="mb-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-medium">Social links</span>
                <span className="text-xs text-light">Optional · shown on your public profile.</span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {SOCIAL_FIELDS.map((m) => (
                  <label key={m.key} className="flex items-center gap-2.5">
                    <span
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface2 text-medium ring-1 ring-border"
                      title={m.label}
                    >
                      <SocialIcon name={m.key} className="h-[18px] w-[18px]" />
                    </span>
                    <input
                      className="input"
                      type="url"
                      inputMode="url"
                      value={socials[m.key] || ""}
                      onChange={(e) => setSocials((s) => ({ ...s, [m.key]: e.target.value }))}
                      placeholder={SOCIAL_PLACEHOLDER[m.key]}
                      aria-label={`${m.label} link`}
                    />
                  </label>
                ))}
              </div>
            </div>
          </div>

          {/* Driver card: a read-only preview here; all editing lives on the
              dedicated /profile/card page. Safety car drivers get their card
              even without ratings. */}
          {(ratingRes.data?.ratings || me.role === "safety") && (
            <div className="mx-auto w-full max-w-[332px] space-y-3 lg:mx-0">
              {/* A card belongs to ONE league and one season of it. With two
                  in play the label says which, or the card sitting under
                  "Applies to: Every league" reads as if it were all of them. */}
              <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-medium">
                Your driver card
                {leagueName && <span className="text-light"> · {leagueName}</span>}
              </div>
              <RatingCard
                driver={{
                  id: me.driverId,
                  name,
                  number: number === "" || number === null ? null : Number(number),
                  country,
                  photoUrl,
                  tier: me.tier,
                  role: me.role ?? null,
                  team: me.team,
                  // The card's SAVED look (edition/framing/picture/animation),
                  // edited on /profile/card, not here. The picture and framing
                  // are the EFFECTIVE ones: a row that set none of its own
                  // follows what the person carries (lib/cardPhoto), so reading
                  // the own values here showed a card without the picture that
                  // the public profile — and every other card on the site —
                  // does show.
                  // `cardShows` is the row's EFFECTIVE picture and framing,
                  // and where it exists it is the whole answer — including a
                  // null picture. Falling through on null would reach for the
                  // login row's own picture, which is not this row's at all
                  // when the page is scoped to another league.
                  cardStyle: me.cardStyle,
                  cardPhotoUrl: me.cardShows ? me.cardShows.cardPhotoUrl : me.cardPhotoUrl,
                  photoPos: me.cardShows ? me.cardShows.photoPos : me.photoPos,
                  cardAnim: me.cardAnim,
                  seasonNumber: me.seasonNumber ?? null,
                }}
                rating={ratingRes.data}
              />
              {/* THE call to action of this column — bright brand button (with
                  the site's shine sweep) so nobody misses that the card itself
                  is editable, plus a one-line teaser of what's in there. It
                  carries THIS row through: the column shows the league the
                  site is on, so the button under it has to open that card. It
                  opened the login's own row — the same bug one page further
                  on. */}
              <Link
                to={`/profile/card?driver=${encodeURIComponent(me.driverId)}`}
                className="shine group flex w-full items-center justify-center gap-2 rounded-lg bg-brand px-5 py-2.5 text-sm font-bold uppercase tracking-wide text-ink shadow-lg shadow-brand/25 transition hover:brightness-105"
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" />
                </svg>
                Edit driver card
                <span className="transition group-hover:translate-x-0.5">→</span>
              </Link>
              <p className="text-center text-xs text-light">
                Unlockable designs, your picture, framing and animation, for every season you raced.
              </p>
            </div>
          )}
        </div>

        {/* Stat tiles — pick which of the six headline stats the public
            profile shows. Unticked tiles simply disappear from the page. */}
        <div className="border-t border-border pt-5">
          <div className="mb-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-medium">Profile stats</span>
            <span className="text-xs text-light">
              Choose up to {MAX_TILES} stat tiles for your public profile. Overtakes, Contacts and Consistency
              need race telemetry and stay hidden in seasons without it.
            </span>
            <span
              className={`ml-auto font-mono text-[11px] font-bold tabular-nums ${
                tiles.length >= MAX_TILES ? "text-warn" : "text-light"
              }`}
            >
              {tiles.length}/{MAX_TILES}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {PROFILE_TILES.map((t) => {
              const on = tiles.includes(t.key);
              const full = !on && tiles.length >= MAX_TILES;
              return (
                <button
                  key={t.key}
                  type="button"
                  aria-pressed={on}
                  disabled={full}
                  title={full ? `Up to ${MAX_TILES} tiles: switch one off first` : undefined}
                  onClick={() =>
                    setTiles((cur) =>
                      on ? cur.filter((k) => k !== t.key) : cur.length >= MAX_TILES ? cur : [...cur, t.key]
                    )
                  }
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-semibold transition ${
                    on
                      ? "border-brand/60 bg-brand/15 text-dark"
                      : full
                      ? "cursor-not-allowed border-border bg-surface2 text-faint"
                      : "border-border bg-surface2 text-light hover:text-medium"
                  }`}
                >
                  {on && (
                    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M5 12l5 5L20 7" />
                    </svg>
                  )}
                  {t.label}
                </button>
              );
            })}
          </div>
          {tiles.length === 0 && (
            <p className="mt-2 text-xs text-light">All tiles hidden: your public profile shows no stat tiles at all.</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
          <button type="button" onClick={save} disabled={saving} className="btn-primary">
            {saving ? "Saving…" : "Save changes"}
          </button>
          {savedAt && <span className="text-sm font-semibold text-ok">Saved.</span>}
          {!multiLeague && (
            <span className="text-xs text-light">Saved to your profile in every league you race in.</span>
          )}
        </div>
      </div>
    </div>
  );
}

// Small "share my profile" button — copies the public profile URL to the
// clipboard and flips to a confirmation for a moment.
function CopyProfileLink({ driverId }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    const url = `${window.location.origin}/drivers/${driverId}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt("Copy your profile link:", url);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }
  return (
    <button type="button" onClick={copy} className="btn-secondary inline-flex items-center gap-1.5">
      {copied ? (
        <>
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5" /></svg>
          Copied
        </>
      ) : (
        <>
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 007.07 0l3-3a5 5 0 00-7.07-7.07l-1.72 1.71M14 11a5 5 0 00-7.07 0l-3 3a5 5 0 007.07 7.07l1.71-1.71" /></svg>
          Copy link
        </>
      )}
    </button>
  );
}

// A link to the Widgets section for somebody it is not open to yet.
function WidgetsClosed({ onBack }) {
  return (
    <div className="card p-6 text-center">
      <h2 className="font-display text-xl font-extrabold uppercase tracking-tight text-dark">Widgets are coming soon</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-light">
        The iPhone widgets are still being tried out. They show up here as soon as they are ready.
      </p>
      <button type="button" className="btn-secondary mt-4" onClick={onBack}>
        Back to your profile
      </button>
    </div>
  );
}

function MyProfile() {
  const { user, logout } = useAuth();
  const { total: adminAttention, summary: adminSummary } = useAdminAttention();
  const tokenBalance = useTokenBalance();
  const raceControlAccess = useRaceControlAccess();
  const graphicsAccess = useApi(useCallback(() => api.graphicsMe(), []));
  // The iPhone widgets: admins only until an admin opens them to everyone.
  const widgetsPage = useWidgetsPage();
  // `current` rather than `slug`: the Personal Area sits outside the /s/<slug>
  // URLs, so on a cold load here there is no slug at all — while the header
  // still names a series (the active one). Following the header is the rule,
  // and where a slug IS set the two are the same series anyway.
  const { current: viewedSeries } = useSeries();
  const me = useApi(useCallback(() => api.me(), []));
  // The person's row per league, for editing one league on its own. A failed
  // read just means no picker (the editor then behaves as for one league).
  const leagues = useApi(useCallback(() => api.myLeagues().catch(() => ({ leagues: [] })), []));
  const [scope, setScope] = useState("all"); // "all" | a league row's driverId
  const [params, setParams] = useSearchParams();
  const tab = sectionKeys(COCKPIT_TABS).includes(params.get("tab")) ? params.get("tab") : "profile";
  // Back from Steam as a returning driver (pages/SteamCallback.jsx): their
  // Steam account led to the driver they raced as, and this page is that
  // driver now. Said once, then the address is tidied up.
  const [welcomeBack, setWelcomeBack] = useState(null);
  const foundAs = params.get("steam") === "found" ? params.get("as") || "" : null;
  useEffect(() => {
    if (foundAs === null) return;
    setWelcomeBack(foundAs || "your driver");
    const next = new URLSearchParams(params);
    next.delete("steam");
    next.delete("as");
    setParams(next, { replace: true });
    // Only when the marker arrives; params/setParams change with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [foundAs]);
  // Back from Steam without being recognised ("connected", "cancelled", ...),
  // for the newcomer who connects it from here (the card below).
  const steamNote = useSteamResult(me.reload);
  const setTab = (key) => {
    if (key === "feedback") return openFeedback(); // the panel, not a section
    // My reports and Admin are pages of their own: the nav draws them as links
    // and navigates by itself, so nothing lands here for them.
    setParams(key === "profile" ? {} : { tab: key }, { replace: true });
  };

  // Current (unsaved) editor draft -> debounced into the live preview of the
  // public page at the bottom, so typing doesn't re-render the whole preview
  // on every keystroke.
  const [draft, setDraft] = useState(null);
  const [previewDraft, setPreviewDraft] = useState(null);
  useEffect(() => {
    const t = setTimeout(() => setPreviewDraft(draft), 300);
    return () => clearTimeout(t);
  }, [draft]);

  // Only the FIRST load blanks the page. A refetch (e.g. after connecting a
  // Steam account) used to unmount the screen mid-render, which threw away the
  // message that was the whole point of coming back here.
  // The leagues read decides WHICH row this page shows (see shownRow below), so
  // it is waited for too — rendering without it draws the login's own league
  // first and swaps a moment later, which is the bug this page had.
  if ((me.loading && !me.data) || (leagues.loading && !leagues.data)) {
    return <Spinner label="Loading your profile…" />;
  }
  if (me.error) return <ErrorBox message={me.error} />;

  // Logged in with Discord but not yet matched to a roster driver. This used to
  // be a dead end ("contact an admin") on the page every new login lands on
  // after signing in, which is a poor first impression and left them nothing to
  // do. It is now the welcome screen: what happens next, plus the two things
  // they CAN do right away.
  if (me.data && me.data.isLinked === false) {
    // The leagues list too: read while there was no driver, it came back
    // empty, and Join (or a Steam link) is what changes that.
    const reloadAll = () => {
      me.reload();
      leagues.reload();
    };
    return <NewMemberWelcome me={me.data} reload={reloadAll} logout={logout} />;
  }

  const d = me.data;
  const leagueList = leagues.data?.leagues || [];
  // The row being SHOWN. "Applies to" says where a save lands, which is a
  // different question from which league you are looking at: on "Every league"
  // the edit is the person's, but the card, the form's values and the public
  // preview still have to belong to ONE row — and the honest one is the league
  // the site is on, not whichever row the Discord login happens to sit on.
  // That was the whole bug: browsing Sunday and being shown the Friday card.
  //
  // Picking a league by hand overrides it, as before. With one league there is
  // nothing to choose and `d` is that row.
  const scoped = scope === "all" ? null : leagueList.find((l) => l.driverId === scope) || null;
  const shownRow = scoped || pickedLeague(leagueList, viewedSeries?.slug || null, null);
  const editing = shownRow ? { ...d, ...shownRow } : d;
  const previewId = shownRow ? shownRow.driverId : d.driverId;
  const shownLeagueName = leagueList.length > 1 ? shownRow?.seriesName || shownRow?.seasonName || null : null;

  return (
    <div className="content-in space-y-6">
      {/* The old dark hero card is gone on purpose: everything it showed
          (name, flag, team, bio, socials) is editable right below and visible
          in the page preview — it only made the page longer. Its quick links
          live up here in the header now. */}
      {/* The way through to the page everyone else sees. It is up here because
          the identity chip in the nav bar no longer goes there: the chip opens
          THIS page now, so the public one needs a door of its own, and the
          header is where the other end of the pair used to keep one. (Whoever
          switches the chip back to the public page in Settings gets the
          opposite button there instead — never both.) It opens the row the
          page is showing, the same one the preview at the bottom links to, so
          in a two-league account it lands on the page you were just editing
          rather than on whichever row the Discord login happens to sit on. */}
      <PageHeader
        eyebrow="Your profile"
        title="My Profile"
        // beside the title on a phone too, as a small button
        rightInline
        right={
          previewId ? (
            <Link to={`/drivers/${previewId}`} className="btn-secondary inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1.5 text-xs sm:px-4 sm:py-2 sm:text-sm">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18z" />
              </svg>
              Public profile
              <span aria-hidden="true" className="text-xs text-faint">↗</span>
            </Link>
          ) : null
        }
      />
      {welcomeBack && (
        <Notice kind="success">
          Welcome back. Your Steam account is the one {welcomeBack} raced with, so your login is linked to that
          driver now, with all your results.
        </Notice>
      )}
      {steamNote && <Notice kind="info">{steamNote}</Notice>}
      {/* A driver who signed themselves up and nobody has checked yet. If they
          raced with us before they first had an account here, Steam is how the
          site finds that old entry (backend lib/newcomers.js), so the card
          stays until they have connected it. */}
      {me.data?.isNewcomer && !me.data?.steam?.linked && (
        <SteamLinkCard steam={me.data.steam} onChanged={me.reload} newcomer />
      )}

      <div className="page-in-steady flex flex-col gap-5 lg:flex-row lg:items-start lg:gap-8">
      <ProfileNav
        nav={profileNav({
          isAdmin: !!user?.isAdmin,
          raceControl: raceControlAccess,
          graphics: !!graphicsAccess.data?.allowed,
          tokens: tokenBalance,
          reportsOpen: REPORTS_OPEN_TO_MEMBERS,
          widgets: widgetsPage.visible,
          cockpitTabs: COCKPIT_TABS,
        })}
        value={tab}
        onSelect={setTab}
        attention={adminAttention}
        attentionSummary={adminSummary}
      />

      {/* Keyed on the tab so the panel beside the nav fades in on every
          switch. Until now only the tab pill moved and the content underneath
          hard-swapped, which read as two different components rather than one
          control moving between views.
          The panel itself only fades; what is inside builds from the top
          down, every section the same way (its cards rise in one after
          another, see the cascades in each section).
          No height animation: a section still loading is only a few pixels
          tall, so gliding from the last section's height shrank the panel to
          nothing and then threw it open again. It keeps at least a screen of
          height instead, so a section that is still loading cannot collapse
          the page under the nav. */}
      <div key={tab} className="content-in min-h-screen min-w-0 flex-1">
      {tab === "settings" ? (
        <SettingsSections />
      ) : tab === "tools" ? (
        <Tools embedded />
      ) : tab === "tokens" ? (
        <Tokens />
      ) : tab === "widgets" ? (
        // A link to ?tab=widgets is valid for everyone (see sectionKeys), so
        // the gate is here: while the answer loads, a spinner; for a member
        // the league has not opened it to yet, a short "coming soon".
        widgetsPage.visible ? (
          <WidgetsSection
            driverName={d.name}
            isPublic={widgetsPage.isPublic}
            isAdmin={widgetsPage.isAdmin}
            androidVisible={widgetsPage.androidVisible}
            androidPublic={widgetsPage.androidPublic}
          />
        ) : widgetsPage.loading ? (
          <Spinner label="Loading…" />
        ) : (
          <WidgetsClosed onBack={() => setTab("profile")} />
        )
      ) : tab === "career" ? (
        // The same view the public page shows, minus the hero: this page
        // already knows whose career it is.
        <DriverCareer careerKey={previewId} embedded />
      ) : tab === "rating" ? (
        <div data-tour="my-rating-panel">
          {/* The leagues ride along: a rating belongs to ONE of them, and the
              panel defaults to the league the site is viewing rather than to
              whichever row the Discord login happens to sit on. The page does
              not render at all until that read has settled (above). */}
          <MyRating me={d} leagues={leagueList} />
        </div>
      ) : tab !== "profile" ? (
        <CockpitPanels tab={tab} onTab={setTab} />
      ) : (
        // Builds from the top down like the other sections: the editor, then
        // the preview of the public page.
        <div className="cascade cascade-auto space-y-6">
      <ProfileEditor
        // Keyed on the row being shown, not just the scope pill: switching
        // league — by the pill OR by the series switcher in the header —
        // restarts the form from that row's saved values (and clears any
        // unsaved typing on purpose).
        key={`${scope}:${previewId}`}
        me={editing}
        leagueName={shownLeagueName}
        leagues={leagueList}
        scope={scope}
        onScope={(key) => { setScope(key); setDraft(null); }}
        onSaved={() => { leagues.reload(); if (!scoped) me.reload(); }}
        onDraftChange={setDraft}
      />

      {/* Live preview of the PUBLIC driver page, overlaid with the unsaved
          edits above — change a tile or the bio and watch it land here.
          Links and race rows are deliberately inert (no accidental navigation
          mid-edit), but CONTROLS stay usable: the Season ⇄ All-time switch and
          the Head-to-Head opponent picker work right inside the preview. */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-3">
          <div>
            <div className="font-mono text-[13px] font-bold uppercase tracking-[0.2em] text-eyebrow">Preview</div>
            <h2 className="font-display text-2xl font-extrabold uppercase tracking-tight text-dark">
              Your public page
            </h2>
          </div>
          <span className="text-xs text-light">
            Updates as you edit above; unsaved changes included.{" "}
            <Link to={`/drivers/${previewId}`} className="transition font-semibold text-link hover:underline">
              Open the real page →
            </Link>
          </span>
        </div>
        <div className="pointer-events-none select-none overflow-hidden rounded-2xl border border-border bg-surface2/40 p-4 sm:p-6 [&_button]:pointer-events-auto [&_select]:pointer-events-auto">
          <DriverProfile
            // Keyed on the row so switching leagues re-fetches that page.
            key={previewId}
            previewId={previewId}
            preview={
              previewDraft
                ? {
                    name: (previewDraft.name || "").trim() || editing.name,
                    number:
                      previewDraft.number === "" || previewDraft.number == null
                        ? null
                        : Number(previewDraft.number),
                    country: previewDraft.country || null,
                    bio: (previewDraft.bio || "").trim() || null,
                    socials: normalizeSocials(previewDraft.socials || {}),
                    profileTiles: previewDraft.tiles,
                    photoUrl: previewDraft.photoUrl,
                    // The card look is NOT overlaid. It is not edited here
                    // (that is /profile/card), and the page being previewed
                    // already fetched it — for the right row, and as the card
                    // really shows it.
                    //
                    // It used to be stamped on from `me`, which is the login's
                    // own row: scoped to another league the preview then wore
                    // a different row's edition, picture and framing, so
                    // reframing the card you were looking at moved nothing
                    // here. And `me` carries the row's OWN picture, where the
                    // page shows the one the person carries, so even unscoped
                    // the preview could drop a picture the real page has.
                  }
                : {}
            }
          />
        </div>
      </section>
        </div>
      )}
      </div>
      </div>
    </div>
  );
}

export default function Profile() {
  const { isLoggedIn } = useAuth();
  // Dev-only: shows the screen a brand-new login lands on, WITHOUT needing to
  // be one. ?demo=newmember is a newcomer who can join; ?demo=newmember-away
  // one the admins turned away; ?demo=newmember-done that one after asking
  // for a seat and linking Steam. There is no way to reach it otherwise on a
  // local machine, since Discord cannot redirect a login to localhost. Same
  // idea as ?opener= on the home page, and equally absent from a build.
  const demo = import.meta.env.DEV ? new URLSearchParams(window.location.search).get("demo") : null;
  if (demo === "newmember" || demo === "newmember-away" || demo === "newmember-done") {
    const done = demo === "newmember-done";
    return (
      <NewMemberWelcome
        demo
        me={{
          discordName: "New driver",
          demoPending: done,
          demoTurnedAway: demo !== "newmember",
          steam: done ? { linked: true, id: "76561198000000000", verifiedAt: new Date().toISOString() } : { linked: false },
        }}
        logout={() => {}}
      />
    );
  }
  return isLoggedIn ? <MyProfile /> : <DiscordLogin />;
}
