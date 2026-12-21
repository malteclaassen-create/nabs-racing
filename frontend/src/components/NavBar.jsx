import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { useSeries, useSeriesPath } from "../context/SeriesContext.jsx";
import { useAuth } from "../hooks/useAuth.js";
import { useTransfersVisible } from "../hooks/useTransfersVisible.js";
import { useGamesVisible } from "../hooks/useGamesVisible.js";
import { useEventRace } from "../hooks/useEventRace.js";
import { useMyEventEntry } from "../hooks/useMyEventEntry.js";
import { useVisiblePoll } from "../hooks/useVisiblePoll.js";
import { useAdminAttention } from "../hooks/useAdminAttention.js";
import { useProfileHome } from "../hooks/useProfileHome.js";
import { PROFILE_HOME_PUBLIC } from "../hooks/profileHome.mjs";
import { useReserveSeats } from "../hooks/useReserveSeats.js";
import AttentionDot from "./AttentionDot.jsx";
import { api } from "../api/client.js";
import Logo from "./Logo.jsx";
import SeasonPicker from "./SeasonPicker.jsx";
import SeriesSwitcher from "./SeriesSwitcher.jsx";
import NotificationBell from "./NotificationBell.jsx";
import GlobalSearch from "./GlobalSearch.jsx";
import { openFeedback } from "./FeedbackWidget.jsx";
import { REPORTS_OPEN_TO_MEMBERS, reportsPath, reportsWindowOpen } from "../reportsAccess.js";
import { useTour } from "./Tour.jsx";
import { DriverAvatar } from "./ui.jsx";
import { useTokenBalance, takeTokenGain, peekTokenGain } from "../hooks/useTokenBalance.js";
import { useRecapSettled } from "./RaceRecap.jsx";
import TokenIcon from "./TokenIcon.jsx";
import { useSlidingHighlight } from "./SlidingTabs.jsx";
import { useMenuPagePreview, useStandingsPreview } from "../hooks/useStandingsPreview.js";
import { StandingsPreviewPanel } from "./StandingsPreview.jsx";
import ErrorBoundary from "./ErrorBoundary.jsx";
import { Check, ChevronRight } from "lucide-react";
import { ArrowDownUp, CalendarCheck, CircleHelp, FileText, FlagCheckered as Flag, House, Mail, MessageSquare, Radio, TriangleAlert, Trophy, User, Users, Newspaper, Grid } from "./icons/filled.jsx";

// The token count, sitting against the profile chip. Only there while the trial
// is switched on (the hook returns null otherwise) and only for a signed-in
// member, so a visitor's bar looks exactly as it always did. Links to the panel
// the number comes from, because a number you cannot click is a number you have
// to go looking for.
//
// It also carries the news. Somebody who raced on Friday should not have to go
// hunting for the reward: the first time they open the site after the result is
// in, the count steps aside, a "+100" rises through its place, and the number
// then climbs from what they had to what they have. Once. The server decides
// what counts as news (unseenGain in backend/src/lib/tokens.js) and is told
// when it has been shown, so it is never played twice for the same race.
const GAIN_ANNOUNCE_MS = 1500; // the "+100" floating through
const GAIN_COUNT_MS = 1100; // the climb to the new total

// Straight to the answer when the site is asked not to move: the same two
// switches every other animation here respects.
function motionOff() {
  return (
    (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) ||
    document.documentElement.classList.contains("fx-lite")
  );
}

function TokenPill({ mobile = false, segment = false }) {
  const balance = useTokenBalance();
  // The news being played right now (with the total it is climbing to), and the
  // number on the pill while it climbs.
  const [play, setPlay] = useState(null);
  const [counting, setCounting] = useState(null);
  // Guards the animation, not the news: whichever of the two pills the bar
  // renders (the strip and the open menu on a phone) asks first gets it, and
  // the hook hands it out exactly once.
  const playing = useRef(false);
  // News waits until the member is past the race recap: the host has to have
  // had its answer, and we must not be ON the recap page. The tokens are the
  // last beat of the evening, after the recap is clicked away.
  const { pathname } = useLocation();
  const recapSettled = useRecapSettled();
  const ready = recapSettled && !/\/recap\//.test(pathname);
  // The capsule's edge lighting up: "ok" (green, twice) while news plays,
  // "spend" (the league pink, once) after a purchase.
  const [run, setRun] = useState(null);
  // The demo number, so the pill can make room for it before it plays.
  const demoN = import.meta.env.DEV ? Number(new URLSearchParams(window.location.search).get("tokendemo")) || 0 : 0;
  const demoPlayed = useRef(false);
  // The widest the number's slot has been this visit. It never narrows again
  // until the next page load, so the capsule does not shrink after a show.
  const widest = useRef(0);

  // Spending: the number glides DOWN to the new total and the pink edge lights
  // up once. Rises are not handled here, they arrive as news below.
  const [gliding, setGliding] = useState(null);
  const glideFrom = useRef(null);
  const lastShown = useRef(null);
  useEffect(() => {
    if (balance === null) return;
    const prev = lastShown.current;
    lastShown.current = balance;
    if (prev === null || balance >= prev || playing.current || motionOff()) return;
    glideFrom.current = prev;
    setRun("spend");
    const off = setTimeout(() => setRun((r) => (r === "spend" ? null : r)), 1500);
    let raf = 0;
    const t0 = performance.now();
    const tick = (t) => {
      const p = Math.min(1, (t - t0) / 800);
      const eased = 1 - Math.pow(1 - p, 3);
      setGliding(p < 1 ? Math.round(prev + (balance - prev) * eased) : null);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(off);
    };
  }, [balance]);

  // Picking the news up. Runs whenever the balance changes, which is also how a
  // member who leaves the site open gets their reward the moment it lands.
  useEffect(() => {
    if (balance === null || playing.current || !ready) return;
    // DEVELOPMENT ONLY: ?tokendemo=250 plays the whole thing with a made-up
    // gain, as often as you like, without a race being scored first. It touches
    // nothing — no ledger row, no "seen" mark — and the branch is compiled out
    // of a built site, because import.meta.env.DEV is a literal false there.
    const demo = import.meta.env.DEV
      ? Number(new URLSearchParams(window.location.search).get("tokendemo"))
      : 0;
    // The demo climbs from 0, whatever the account really holds.
    if (demo > 0) demoPlayed.current = true;
    const news = demo > 0
      ? { gained: demo, from: 0, reasons: [{ title: "Raced a round", detail: "Demo" }] }
      : takeTokenGain();
    if (!news) return;
    // Nothing to play: hand the member the new number and tell the server it
    // has been shown, so it is not saved up for the next visit either.
    if (motionOff()) {
      if (!demo) api.markTokensSeen().catch(() => {});
      return;
    }
    playing.current = true;
    setRun("ok");
    setPlay({ ...news, to: demo > 0 ? demo : balance, demo: demo > 0 });
    setCounting(news.from);
  }, [balance, ready]);

  // Playing it. Deliberately its OWN effect, keyed on the news rather than on
  // the balance: the first version hung both on the balance, so the refetch
  // that delivered the new total also tore down the animation it had just
  // started, and the pill sat there showing "+250" for good.
  useEffect(() => {
    if (!play) return;
    let raf = 0;
    const timer = setTimeout(() => {
      const startedAt = performance.now();
      const tick = (t) => {
        const p = Math.min(1, (t - startedAt) / GAIN_COUNT_MS);
        const eased = 1 - Math.pow(1 - p, 3); // easeOutCubic, like every count on this site
        setCounting(Math.round(play.from + (play.to - play.from) * eased));
        if (p < 1) {
          raf = requestAnimationFrame(tick);
          return;
        }
        playing.current = false;
        setRun(null);
        setPlay(null);
        // A demo keeps its made-up total on the pill until the next page load.
        if (!play.demo) setCounting(null);
        if (!play.demo) api.markTokensSeen().catch(() => {});
      };
      raf = requestAnimationFrame(tick);
    }, GAIN_ANNOUNCE_MS);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(raf);
    };
  }, [play]);

  if (balance === null) return null;
  const announcing = play && counting === play.from;
  // While news is held back the old number stays up, so it can climb later.
  const held =
    !play && !ready
      ? peekTokenGain() || (demoN > 0 && !demoPlayed.current ? { from: 0, gained: demoN, to: demoN } : null)
      : null;
  const shown = counting ?? gliding ?? (held ? held.from : balance);
  // How wide the number's slot is, in characters (the font is monospaced, so
  // a character is exactly 1ch). While news waits or plays it is already as
  // wide as the widest thing it will hold, the old number, the new one and
  // the "+250", so the capsule does not grow in the middle of the show and
  // the "+250" never spills into the star. Otherwise it follows the number,
  // and the width glides rather than jumps (see the transition below).
  const len = (n) => String(Math.round(Number(n) || 0)).length;
  const news = play || held;
  const want = news
    ? Math.max(len(news.from), len(play ? play.to : news.to ?? balance), len(news.gained) + 1)
    : gliding !== null
      ? Math.max(len(glideFrom.current), len(balance))
      : len(shown);
  const slot = Math.max(want, widest.current);
  widest.current = slot;
  // What the tokens were for, for the tooltip: "Raced a round, Spa" reads
  // better than a bare number when somebody wonders where it came from.
  const why = play?.reasons?.length
    ? play.reasons.map((r) => [r.title, r.detail].filter(Boolean).join(", ")).join(" · ")
    : null;

  return (
    <NavLink
      to="/profile?tab=tokens"
      title={why ? `+${play.gained} tokens: ${why}` : "Your NABS Tokens"}
      className={`nav-identity-points inline-flex items-center gap-1.5 font-mono text-[15px] font-bold tabular-nums transition ${
        segment
          ? // the right half of the identity capsule: shares its border with the chip
            "border-l border-border bg-brand/10 py-1.5 pl-2.5 pr-3 text-dark hover:bg-brand/20"
          : `rounded-lg border border-border px-2.5 py-1.5 text-dark hover:bg-surface2 ${mobile ? "" : "ml-1"}`
      } ${segment ? "" : "nav-pill-solo"} ${play ? "token-pill-celebrating" : ""} ${run ? `token-run-${run}` : ""}`}
    >
      {/* The coin catches the light now and then. See .nav-coin in index.css. */}
      <span className="nav-coin" style={{ "--coin-mask": "url(/nabs-star.webp)" }}>
        <TokenIcon className="h-5 w-5" />
      </span>
      {/* The count and the "+100" share one slot: the number steps aside while
          the news rises through its place, then comes back and climbs. */}
      <span
        className="relative inline-flex items-center justify-end leading-none transition-[min-width] duration-300"
        style={{ minWidth: `${Math.max(1, slot)}ch` }}
      >
        <span className={announcing ? "invisible" : undefined}>{shown}</span>
        {announcing && (
          // Green, not the league's pink: this is the one place on the bar
          // where a colour means "you gained something", and the site keeps
          // green for exactly that (the same --c-ok every "done" uses).
          <span className="token-gain absolute inset-0 flex items-center justify-end whitespace-nowrap leading-none text-ok">
            +{play.gained}
          </span>
        )}
      </span>
      <span className="sr-only"> points{play ? `, ${play.gained} earned since your last visit` : ""}</span>
    </NavLink>
  );
}

function AuthControl({ mobile = false }) {
  const { user, isLoggedIn } = useAuth();
  // Nothing for anyone but an admin, and nothing at all when the office is
  // clear. See hooks/useAdminAttention.js for why it lives on the profile chip.
  const { total, summary } = useAdminAttention();
  // Where "me" leads. My Profile by default — the page that is actually yours
  // — with the public driver page one button away on it. Whoever wants the old
  // order back sets it in Settings; see hooks/profileHome.mjs.
  const { mode: profileHome, pathFor } = useProfileHome();
  if (isLoggedIn) {
    const name = user.driverName || user.discordName || "Profile";
    const chip = (
      <NavLink
        to={pathFor(user.driverId)}
        title={profileHome === PROFILE_HOME_PUBLIC && user.driverId ? "Your public driver page" : "Your profile"}
        data-tour="nav-profile"
        className={({ isActive }) =>
          // `relative` is new: the dot below is positioned against this chip,
          // and without it the nearest positioned ancestor is the whole nav
          // strip, which would park it somewhere else entirely.
          // The picture sits in an even 4px of space on all four sides: pl-1 and
          // py-1 for three of them, pr-1 for the gap to the dividing line. That
          // also puts the round avatar exactly in the middle of the capsule's
          // round left end. The name only appears from xl up, and once it is
          // there the line needs proper room after the text instead.
          `nav-identity-me relative flex items-center gap-2 text-sm font-semibold transition ${
            mobile ? "w-full rounded-lg px-2 py-1.5" : "py-1 pl-1 pr-1 xl:pr-2.5"
          } ${isActive ? "bg-brand/20 text-dark" : "text-medium hover:bg-surface2"}`
        }
      >
        <DriverAvatar name={name} photoUrl={user.avatarUrl} color="#4251a8" size={26} className="nav-avatar" />
        <span className={`max-w-[8rem] truncate ${mobile ? "" : "hidden xl:inline"}`}>{name}</span>
        <AttentionDot total={total} summary={summary} className="absolute right-1 top-1" />
      </NavLink>
    );
    return mobile ? (
      // On the phone the chip is a full-width row, so the pill goes beside it
      // rather than after it and the two share the line.
      <div className="flex w-full items-center gap-2">
        {chip}
        <TokenPill mobile />
      </div>
    ) : (
      // One capsule: who you are on the left, what you have on the right.
      <div className="nav-identity ml-1 inline-flex items-stretch overflow-hidden rounded-full border border-border bg-card shadow-sm">
        {chip}
        <TokenPill segment />
      </div>
    );
  }
  return (
    <NavLink
      to="/profile"
      className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-brand/40 bg-brand/10 px-3.5 py-2 text-sm font-bold text-dark transition hover:bg-brand/20 ${
        mobile ? "w-full" : ""
      }`}
    >
      Sign in
    </NavLink>
  );
}

// The season switcher lives on the Home page (season ticker line); on the
// season-scoped standings pages below it ALSO docks into the bar (compact
// pill on desktop, a row in the mobile menu) so you can hop seasons without
// going back Home. The docked pill fades in/out as you move on/off these
// pages — see .nav-season-dock. (Paths are checked with the /s/<slug> series
// prefix stripped.)
const SEASON_PAGES = ["/drivers", "/constructors", "/races", "/transfers"];

// Nav links, built per render: series-scoped pages carry the /s/<slug> prefix
// of the series being viewed; Race Info (downloads) is global and has none.
function navLinks(p) {
  return [
    // `alsoActiveOn`: the root renders the primary series' home ITSELF rather
    // than redirecting to /s/<slug>, so the address stays "/" while this link
    // points at "/s/<slug>". NavLink compares the two, finds no match, and left
    // the nav with nothing highlighted on the one page everybody lands on and
    // shares. Both addresses are the same page, so both light the same item.
    { to: p(""), label: "Home", end: true, alsoActiveOn: "/" },
    // Drivers + Constructors are folded into one "Standings" item with a
    // hover flyout (see StandingsNav); on mobile they show as two links.
    { standings: true, label: "Standings" },
    // `tour` marks the ones the newcomer tour walks you along (see Tour.jsx).
    { to: p("/races"), label: "Races", tour: "nav-races" },
    { to: p("/attendance"), label: "Attendance", tour: "nav-attendance" },
    // The coming season's sign-up (pages/SeasonSignup.jsx), only while open.
    { to: p("/season-signup"), label: "Sign-up" },
    { to: p("/live"), label: "Live", tour: "nav-live" },
    { to: "/news", label: "News" },
    { to: "/games", label: "Games" },
    { to: "/downloads", label: "Race Info" },
  ];
}

// A special event's nav (Series.kind "event"): one race, so no standings and
// no calendar. What it offers follows the race (utils/eventPhase.js):
//   before  Event · Sign up · Race Info · Live (greyed until race night,
//           unless the race server is already up with a session on it:
//           practice in the days before is worth watching too)
//   live    Live first, then Event · Entry list · Race Info
//   after   Event · Results · Race replay
// `disabled` items render as plain text with their `hint` (the race date).
// The entry list is named after what it is to the viewer: "Sign up" until they
// have, "Attendance" once they are in. On race night there is nothing left to
// sign up for, so it is the entry list again for everybody else.
export function eventEntryLabel(phase, signedUp) {
  if (signedUp) return "Attendance";
  return phase === "live" || phase === "pending" ? "Entry list" : "Sign up";
}

// Where that item leads: the sign-up page of its own while it says "Sign up",
// the attendance page (entry list, and the car to change) otherwise.
export function eventEntryPath(phase, signedUp) {
  return eventEntryLabel(phase, signedUp) === "Sign up" ? "/signup" : "/attendance";
}

export function eventNavLinks(p, race, phase, signedUp = false, serverUp = false) {
  const home = { to: p(""), label: "Event", end: true, alsoActiveOn: "/" };
  const entry = { to: p(eventEntryPath(phase, signedUp)), label: eventEntryLabel(phase, signedUp) };
  const ready = { to: "/downloads", label: "Race Info" };
  const live = { to: p("/live"), label: "Live" };
  if (phase === "after" && race) {
    return [home, { to: p(`/races?race=${race.id}`), label: "Results" }, { to: p(`/recap/${race.id}`), label: "Race replay" }];
  }
  if (phase === "live" || phase === "pending") return [live, home, entry, ready];
  if (serverUp) return [home, entry, ready, live];
  const day = race?.date ? new Date(race.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : null;
  return [home, entry, ready, { ...live, disabled: true, hint: day }];
}

// Desktop variant: the active page is marked by ONE pink line under its label
// that GLIDES between the items (NavGlideLine), so the item itself only
// switches its text colour and carries the `is-active` marker the line follows.
// No box behind any item, hovered or not: the line is the only mark, the way a
// broadcast site's menu does it.
const desktopLinkClass = ({ isActive }) =>
  `relative flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 text-[13px] font-semibold transition xl:px-3 xl:text-sm ${
    isActive ? "is-active text-dark" : "text-medium hover:text-dark"
  }`;

// The pages under "Standings", in menu order, for the desktop flyout and the
// phone sheet alike. `preview` is what the panel beside the desktop menu shows
// while that row is pointed at: the drivers' table, the teams', the latest
// moves or the Hall of Fame (components/StandingsPreview.jsx).
// A special event (Series.kind "event") is one race in a series of its own:
// it has a driver table but no constructors' fight and no transfer market.
function standingsPages(seriesPath, transfers, multiTier, isEvent = false) {
  return [
    { to: seriesPath("/drivers"), Icon: User, title: "Drivers", sub: "Driver standings", tour: "nav-drivers", preview: "drivers" },
    !isEvent && {
      to: seriesPath("/constructors"),
      Icon: Users,
      title: "Constructors",
      sub: multiTier ? "Tier 1 & Tier 2" : "Constructor standings",
      preview: "constructors",
    },
    transfers && !isEvent && { to: seriesPath("/transfers"), Icon: ArrowDownUp, title: "Transfers", sub: "Team changes, round by round", preview: "transfers" },
    { to: seriesPath("/records"), Icon: Trophy, title: "Hall of Fame", sub: "All-time records", preview: "records" },
  ].filter(Boolean);
}

// The end of a standings row: a check on the page you are on, an arrow on the
// others.
function RowEnd({ active }) {
  return active ? (
    <Check className="h-4 w-4 shrink-0 text-eyebrow" strokeWidth={3} aria-hidden="true" />
  ) : (
    <ChevronRight className="h-4 w-4 shrink-0 text-faint" strokeWidth={2} aria-hidden="true" />
  );
}

// A standings row in the phone sheet: icon tile, display title, one line on
// what is behind it. The active page gets the usual brand tint.
function SheetRow({ to, Icon, title, sub }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `flex items-center gap-3 rounded-2xl px-2 py-1.5 transition ${
          isActive ? "bg-brand/20 ring-1 ring-inset ring-brand/50" : "hover:bg-surface2"
        }`
      }
    >
      {({ isActive }) => (
        <>
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${isActive ? "bg-brand text-ink" : "bg-surface2 text-medium"}`}>
            <Icon className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-display text-sm font-extrabold uppercase tracking-tight text-dark">{title}</span>
            <span className="mt-0.5 block truncate text-[12px] text-light">{sub}</span>
          </span>
          <RowEnd active={isActive} />
        </>
      )}
    </NavLink>
  );
}

// One square in the sheet's grid: everything that is not a standings page.
// Either a link, or (with onClick) something that happens in place, like the
// feedback panel. `alsoActiveOn` mirrors the desktop nav: the root and
// /s/<slug> are the same page, so both light the Home square (see navLinks).
// `badge` sits on the icon's corner: cars on track, free seats.
function SheetTile({ to, end, alsoActiveOn, Icon, label, hint, badge = null, onClick }) {
  const { pathname } = useLocation();
  const base = "flex min-w-0 flex-col items-center gap-1 rounded-xl px-0.5 py-2.5 text-center text-xs font-semibold transition";
  const idle = "bg-surface2 text-medium hover:text-dark";
  const inner = (active) => (
    <>
      <span className={`relative flex h-8 w-8 items-center justify-center rounded-lg ${active ? "bg-brand text-ink" : ""}`}>
        <Icon className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
        {badge}
      </span>
      <span className="max-w-full truncate">{label}</span>
    </>
  );
  if (onClick) {
    return (
      <button type="button" onClick={onClick} title={hint} className={`${base} ${idle}`}>
        {inner(false)}
      </button>
    );
  }
  return (
    <NavLink
      to={to}
      end={end}
      title={hint}
      className={({ isActive }) =>
        `${base} ${isActive || alsoActiveOn === pathname ? "bg-brand/20 text-dark ring-1 ring-inset ring-brand/50" : idle}`
      }
    >
      {({ isActive }) => inner(isActive || alsoActiveOn === pathname)}
    </NavLink>
  );
}

// Section eyebrow inside the mobile menu — same mono label style as the page
// eyebrows, with a hairline running out to the right edge.
function MobileMenuLabel({ children }) {
  return (
    <div className="flex items-center gap-3 px-2 pb-1 pt-3">
      <span className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-eyebrow">{children}</span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

// The phone tab bar's marks: the filled symbols (components/icons/filled.jsx),
// as an iOS tab bar draws them.
const TAB_ICONS = { home: House, races: Flag, standings: Trophy, live: Radio, me: User };

// The pages the "Standings" item covers (matched with the series prefix
// stripped, so it lights up inside every series).
const STANDINGS_PAGES = ["/drivers", "/constructors", "/transfers", "/records"];

// The phone's tab bar: the five places a member goes on a race night, one tap
// away at the bottom edge where the thumb already is, the way native apps do
// it. Everything else (Attendance, Hall of Fame, Race Info, Feedback,
// Stewarding) stays in the burger menu up top. Phones and tablets only — from
// lg up the full nav is in the bar and this would only repeat it.
//
// Placed where iOS puts its own tab bars (measured against one on an iPhone 15
// Pro): 21px in from both sides and from the bottom edge, 62px tall.
//
// Its height lives in --bnav (index.css), which the page's bottom padding and
// every floating toast read, so nothing ends up hidden behind it. The glass
// look (.liquid-glass) is in index.css, with why it can afford the blur the top
// bar gives up on phones.
function BottomNav({ seriesPath, liveNow, onTap, event = null }) {
  const location = useLocation();
  const { user, isLoggedIn } = useAuth();
  const { total, summary } = useAdminAttention();
  const { pathFor } = useProfileHome();
  const pathNoSeries = location.pathname.replace(/^\/s\/[^/]+/, "") || "/";
  const ref = useRef(null);
  // The tab that was just tapped, ahead of the route. Navigation runs inside a
  // React transition (v7_startTransition in main.jsx), so while a heavy page
  // (the standings, Live) renders on a phone, NavLink still lights the old tab
  // and the tap looks like it did nothing. The lens moves on the tap instead,
  // and hands over to the real active state once the route lands.
  const [tapped, setTapped] = useState(null);
  useEffect(() => setTapped(null), [location.pathname]);
  // Counts hops to another tab: the glass wobbles on a hop, not on page load
  // or on the late re-measures useSlidingHighlight does while fonts settle.
  const [hop, setHop] = useState(0);

  // Touch goes on the finger lifting, not on the browser's click. WebKit only
  // turns a tap into a click when nothing visible changed on the page while
  // the finger was down; if something did, it treats the tap as a hover and
  // drops the click. While a new page fades and cascades in, something always
  // has — so taps on the bar went nowhere until the page had settled. Native
  // tab bars switch on touch-up, and so does this. The click that may still
  // follow is swallowed below so the route is not pushed twice. Mouse and
  // keyboard keep the ordinary click.
  const navigate = useNavigate();
  const touch = useRef(null); // { id, x, y } while a finger is on a tab
  const touchNavAt = useRef(0);
  const go = (el, t) => {
    if (!el.classList.contains("is-active")) setHop((h) => h + 1);
    setTapped(t.key);
    // The open menu gets out of the way with the tap, also for the tab you
    // are already on (Profile on your profile), where no route change would.
    onTap();
  };
  const pill = useSlidingHighlight(ref, [location.pathname, tapped]);
  // Profile is the one tab behind a lazy chunk; fetch it while the phone is
  // idle so the first tap on it skips the loading skeleton. The reads behind
  // the other tabs go along too: once they are in the api client's memory
  // (GET_CACHE), the first visit to Races or the standings opens with its
  // content instead of an empty page waiting on the network. Small JSON, once
  // per visit, and the pages ask for the very same addresses.
  useEffect(() => {
    const warm = () => {
      import("../pages/Profile.jsx").catch(() => {});
      for (const read of [api.events, api.driverStandings, api.t1Standings, api.t2Standings, api.liveServers]) {
        read().catch(() => {});
      }
      // The calendar, and with it the result of the last round run: Home's
      // hero shows that podium (and the sprint's, on a sprint weekend).
      api
        .races()
        .then((list) => {
          const done = (list || []).filter((r) => !r.isSpecialEvent && r.number != null && r.isCompleted);
          const last = done[done.length - 1];
          if (last) api.raceResults(last.id).catch(() => {});
          if (last?.sprintRaceId) api.raceResults(last.sprintRaceId).catch(() => {});
        })
        .catch(() => {});
    };
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(warm, { timeout: 4000 });
      return () => window.cancelIdleCallback(id);
    }
    const t = setTimeout(warm, 2500);
    return () => clearTimeout(t);
  }, []);

  const name = isLoggedIn ? user.driverName || user.discordName || "Profile" : "";
  const profileTo = isLoggedIn ? pathFor(user.driverId) : "/profile";
  // A special event has four tabs: no standings, and the race's own pages in
  // place of the calendar (see eventNavLinks).
  const eventTabs = event && [
    { key: "home", to: seriesPath(""), end: true, label: "Event", icon: TAB_ICONS.home, forced: location.pathname === "/" },
    event.phase === "after" && event.race
      ? { key: "results", to: seriesPath(`/races?race=${event.race.id}`), label: "Results", icon: TAB_ICONS.standings }
      : { key: "entry", to: seriesPath(eventEntryPath(event.phase, event.signedUp)), label: eventEntryLabel(event.phase, event.signedUp), icon: TAB_ICONS.races },
  ];
  const tabs = [
    ...(eventTabs || [
      { key: "home", to: seriesPath(""), end: true, label: "Home", icon: TAB_ICONS.home, forced: location.pathname === "/" },
      { key: "races", to: seriesPath("/races"), label: "Races", icon: TAB_ICONS.races },
    ]),
    !event && {
      key: "standings",
      to: seriesPath("/drivers"),
      label: "Standings",
      icon: TAB_ICONS.standings,
      forced: STANDINGS_PAGES.some((p) => pathNoSeries.startsWith(p)),
    },
    { key: "live", to: seriesPath("/live"), label: "Live", icon: TAB_ICONS.live },
    {
      key: "me",
      to: profileTo,
      label: isLoggedIn ? "Profile" : "Sign in",
      icon: TAB_ICONS.me,
      forced: pathNoSeries.startsWith("/profile") || (isLoggedIn && location.pathname === profileTo),
    },
  ].filter(Boolean);

  return (
    <nav
      aria-label="Main"
      className="bottom-nav fixed left-[max(21px,env(safe-area-inset-left))] right-[max(21px,env(safe-area-inset-right))] bottom-[max(21px,env(safe-area-inset-bottom))] z-chrome lg:hidden"
    >
      <div
        ref={ref}
        className="liquid-glass relative mx-auto flex h-[62px] max-w-md items-stretch rounded-full p-1"
      >
        {pill && (
          // Outer span travels (springy, see .bottom-nav-lens); the inner one
          // is the glass, and wobbles — wide and flat mid-flight, settling
          // round — on each hop to another tab, which is what the key does.
          <span
            aria-hidden
            className="bottom-nav-lens absolute left-0 top-0"
            style={{ transform: `translate(${pill.left}px, ${pill.top}px)`, width: pill.width, height: pill.height }}
          >
            <span key={hop} className={`liquid-glass-lens block h-full w-full rounded-full ${hop ? "bottom-nav-lens-glass" : ""}`} />
          </span>
        )}
        {tabs.map((t) => (
          <NavLink
            key={t.key}
            to={t.to}
            end={t.end}
            onPointerDown={(e) => {
              touch.current = e.pointerType === "touch" ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
            }}
            // iOS takes the touch over for a scroll or a long press: no tap.
            onPointerCancel={() => (touch.current = null)}
            onPointerUp={(e) => {
              const d = touch.current;
              touch.current = null;
              if (!d || d.id !== e.pointerId || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12) return;
              touchNavAt.current = Date.now();
              go(e.currentTarget, t);
              // Like a link: the page you are already on is replaced, not stacked.
              navigate(t.to, { replace: location.pathname === t.to });
            }}
            onClick={(e) => {
              if (Date.now() - touchNavAt.current < 800) {
                e.preventDefault();
                return;
              }
              go(e.currentTarget, t);
            }}
            className={({ isActive }) =>
              `relative flex min-w-0 flex-1 touch-manipulation select-none flex-col items-center justify-center gap-0.5 rounded-full transition-colors ${
                (tapped ? tapped === t.key : isActive || t.forced) ? "is-active text-accent" : "text-medium"
              }`
            }
            // touch-manipulation: no double-tap-to-zoom wait on the tap. The grey
            // iOS tap flash goes too; the press dip below is the feedback.
            style={{ WebkitTapHighlightColor: "transparent" }}
          >
            <span className="bottom-nav-press flex flex-col items-center gap-0.5">
            <span className="relative flex h-6 items-center justify-center">
              {t.key === "me" && isLoggedIn ? (
                <>
                  <DriverAvatar name={name} photoUrl={user.avatarUrl} color="#4251a8" size={24} />
                  <AttentionDot total={total} summary={summary} className="absolute -right-1 -top-0.5" />
                </>
              ) : (
                <t.icon className="h-[22px] w-[22px]" />
              )}
              {/* Same fact as the count on the desktop Live item: cars out right now. */}
              {t.key === "live" && liveNow > 0 && (
                <span className="absolute -right-3 -top-1 min-w-[1.1rem] rounded-full bg-brand px-1 text-center font-mono text-[10px] font-bold leading-[1.1rem] tabular-nums text-ink">
                  {liveNow}
                </span>
              )}
            </span>
            <span className="max-w-full truncate text-[11px] font-semibold leading-none">{t.label}</span>
            </span>
            {t.key === "live" && liveNow > 0 && <span className="sr-only"> ({liveNow} on track)</span>}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

// How wide the Standings menu is: the rows on the left, the table on the right.
// The menu opens as a plain list of the four pages (narrow) and widens to make
// room for the preview the first time a row is pointed at or focused.
const STANDINGS_ROWS_W = 322;
const STANDINGS_PANEL_W = 260;
const STANDINGS_MENU_W = STANDINGS_ROWS_W + STANDINGS_PANEL_W + 18; // + padding and gap

// "Standings" nav item: one entry that opens a menu of the standings pages on
// hover (and on click, for touch/keyboard). Highlighted while on any of them.
// Beside the rows sits the top of the table as it stands, so who is how far
// ahead is there before you have picked a page: the drivers' table, or the
// teams' while the Constructors row is pointed at.
function StandingsNav({ seriesPath }) {
  const [open, setOpen] = useState(false);
  // The transfer market is held back from the public for now (hooks/useTransfersVisible.js).
  const transfers = useTransfersVisible();
  const location = useLocation();
  const ref = useRef(null);
  const closeTimer = useRef(null);
  // A running tour holds this open. Everything that normally shuts it — the
  // pointer leaving on its way somewhere else, a press anywhere outside — is
  // exactly what a reader does during the step that talks about these three
  // links: they move to the coach-mark and press its button. The flyout shut
  // itself before they got there, the tour lost its target, and the step that
  // was supposed to show the standings quietly became a step about nothing.
  // Only a navigation closes it while a tour is on, which is the one case that
  // means the reader is done with it.
  const { active: tourActive } = useTour();
  const pathNoSeries = location.pathname.replace(/^\/s\/[^/]+/, "") || "/";
  const active = STANDINGS_PAGES.some((p) => pathNoSeries.startsWith(p));
  // Nothing is asked for until the menu opens for the first time.
  const preview = useStandingsPreview(open);
  // What the panel shows: nothing until a row is pointed at or focused, so the
  // menu opens as the plain list it always was and only then grows the preview.
  const [view, setView] = useState(null);
  // The preview's content stays a moment after the pointer leaves the rows,
  // so it can fade out while the menu narrows instead of vanishing first.
  const [lingering, setLingering] = useState(null);
  useEffect(() => {
    if (view) {
      setLingering(view);
      return undefined;
    }
    const t = setTimeout(() => setLingering(null), motionOff() ? 0 : 130);
    return () => clearTimeout(t);
  }, [view]);
  useEffect(() => {
    if (!open) setLingering(null);
  }, [open]);
  const panelView = view || lingering;
  // The menu's height follows its content with a transition. Measured as
  // layout (offsetHeight), not on screen: the card scales while it opens and
  // closes, and a measurement taken mid-scale pinned the menu too short on a
  // quick reopen, cutting the lower rows off until it grew back.
  const gridRef = useRef(null);
  const [gridH, setGridH] = useState(null);
  useLayoutEffect(() => {
    const el = gridRef.current;
    if (!el) return undefined;
    const read = () => setGridH(el.offsetHeight);
    read();
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // The Transfers and Hall of Fame previews, read the first time their row is
  // pointed at. Keyed on what the panel SHOWS, not on the menu being open: the
  // panel stays mounted (and keeps its view) after the menu closes and while
  // its content lingers, and handing the hook nothing at that moment left the
  // panel drawing a page with no data, which took the whole site down.
  const page = useMenuPagePreview(panelView);
  // Pulled left when the menu would run past the window's right edge (the
  // nav sits at the right of the bar, so at narrower desktop widths it does).
  const [shift, setShift] = useState(0);

  // Hover open with a short close delay, so slipping off the button on the way
  // down to the menu doesn't snap it shut (the transparent bridge below also
  // keeps the pointer inside the hover region across the gap).
  const cancelClose = () => { if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; } };
  const openNow = () => { cancelClose(); setOpen(true); };
  const closeSoon = () => {
    if (tourActive) return;
    cancelClose();
    closeTimer.current = setTimeout(() => setOpen(false), 140);
  };

  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => () => cancelClose(), []);
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (!tourActive && ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey); };
  }, [open, tourActive]);
  // Measured before paint, so the menu never shows up half off screen.
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    setView(null);
    // Placed for the full width, so the menu does not slide sideways when the
    // preview opens.
    const left = ref.current.getBoundingClientRect().left;
    setShift(Math.min(0, document.documentElement.clientWidth - 16 - left - STANDINGS_MENU_W));
  }, [open]);

  // One menu row, styled to match the series/season switcher menus: an icon
  // badge (brand-filled while active), a display title, a sub-line, and the
  // check mark on the page you are on. Pointing at a row (or tabbing to it)
  // switches the table beside it.
  const itemCls = ({ isActive }) =>
    `glass-menu-item flex w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left ${
      isActive ? "liquid-glass-lens" : "hover:bg-surface2"
    }`;
  const isEvent = useSeries().current?.kind === "event";
  const pages = standingsPages(seriesPath, transfers, preview.data?.multiTier, isEvent);

  return (
    <div ref={ref} className="relative" onMouseEnter={openNow} onMouseLeave={closeSoon}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        // Back on the button: the preview folds away and the menu is the plain
        // list again.
        onMouseEnter={() => open && setView(null)}
        aria-haspopup="menu"
        aria-expanded={open}
        data-tour="nav-standings"
        className={`flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-2 text-[13px] font-semibold transition xl:px-3 xl:text-sm ${
          active ? "is-active text-dark" : "text-medium hover:text-dark"
        }`}
      >
        Standings
        <svg viewBox="0 0 24 24" className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {/* The menu stays mounted and fades/scales in and out (same transition as
          the series & season switchers), so it matches them in look AND motion.
          Closed, it's `invisible` + `pointer-events-none` so it captures nothing
          and leaves no phantom hover zone below the button. The outer wrapper
          starts flush with the button (top-full) and carries the visual gap as
          TRANSPARENT padding, so the pointer never leaves the hover region on
          the way down to the card. */}
      <div
        className={`absolute top-full z-dropdown pt-2 ${open ? "" : "pointer-events-none"}`}
        style={{ left: shift }}
      >
        <div
          data-tour="nav-standings-menu"
          className={`liquid-glass glass-dense glass-menu standings-menu rounded-3xl p-1.5 ${open ? "is-open" : ""} ${view ? "has-preview" : ""}`}
          // Springs out of the button even when the card has been pulled left.
          style={{
            width: view ? STANDINGS_MENU_W : STANDINGS_ROWS_W + 12,
            transformOrigin: `${24 - shift}px 0`,
          }}
        >
          {/* The height glides too: the preview is taller than the four rows,
              and its content changes as it loads and from row to row. */}
          <div className="standings-menu-body" style={gridH != null ? { height: gridH } : undefined}>
          <div
            ref={gridRef}
            className="standings-menu-grid grid"
            style={{ gridTemplateColumns: `${STANDINGS_ROWS_W}px ${view ? STANDINGS_PANEL_W : 0}px`, columnGap: view ? 6 : 0 }}
          >
          <div role="menu" aria-label="Standings" className="flex flex-col gap-0.5">
            {pages.map((pg, i) => (
              <NavLink
                key={pg.title}
                to={pg.to}
                role="menuitem"
                data-tour={pg.tour}
                className={itemCls}
                style={{ "--i": i }}
                onMouseEnter={() => setView(pg.preview)}
                onFocus={() => setView(pg.preview)}
              >
                {({ isActive }) => (
                  <>
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${isActive ? "bg-brand text-ink" : "bg-surface2 text-medium"}`}>
                      <pg.Icon className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-display text-sm font-bold uppercase tracking-tight text-dark">{pg.title}</span>
                      <span className="mt-0.5 block truncate font-mono text-[11px] text-light">{pg.sub}</span>
                    </span>
                    <RowEnd active={isActive} />
                  </>
                )}
              </NavLink>
            ))}
          </div>
          <div className="standings-menu-panel min-w-0 overflow-hidden" aria-hidden={!view}>
            <div style={{ width: STANDINGS_PANEL_W }} className="h-full">
              {panelView && (
                <ErrorBoundary fallback={null} resetKey={panelView}>
                  <StandingsPreviewPanel preview={preview} view={panelView} page={page} />
                </ErrorBoundary>
              )}
            </div>
          </div>
          </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// The active page's line under the desktop nav, in px. It sits on the item's
// bottom edge, inside its padding, a few px under the label.
const NAV_LINE = 3;

// The desktop nav's active-page mark: a solid line in NABS pink under the
// label, as wide as the words (the box comes in with the side padding trimmed
// off). It used to be a tinted box with a ring round the whole item. The colour
// is `accent`, not `brand`: the same pink on the dark theme, and a deeper one
// on the light theme, where the pale brand pink all but vanishes as a 3px line
// on a pale bar. A series with a colour of its own gets its own line.
//
// It glides by transform alone: moving AND resizing are a translate plus a
// scale from the old box to the new one, which the browser runs off the main
// thread. Animating `width` instead needed the page to lay out every frame, and
// a page that is busy building itself (Races, with its result table) froze the
// size: the mark slid over at the old width and only snapped small at the end.
function NavGlideLine({ box }) {
  const ref = useRef(null);
  const last = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const prev = last.current;
    last.current = box;
    el.style.width = `${box.width}px`;
    const at = (b) => `translate(${b.left}px, ${b.top + b.height - NAV_LINE}px)`;
    if (!prev || !box.width) {
      el.style.transition = "none";
      el.style.transform = at(box);
      return;
    }
    // Start where it was, at its old width (the new line scaled), then let go.
    el.style.transition = "none";
    el.style.transform = `${at(prev)} scale(${prev.width / box.width}, 1)`;
    void el.offsetWidth;
    el.style.transition = "";
    el.style.transform = at(box);
  }, [box]);
  return (
    <span
      ref={ref}
      aria-hidden
      style={{ height: NAV_LINE }}
      className="nav-glide pointer-events-none absolute left-0 top-0 will-change-transform rounded-full bg-accent"
    />
  );
}

// Where the frost glints on the menu bar in the winter weeks: side, distance
// from that edge, from the top (px), and when its first glint comes (s). All
// close to the corners; the ones further in (is-far) are left out on a
// phone, where the frost keeps to the very corners and a glint out in the
// open looked like a close button.
const FROST_GLINTS = [
  ["left", 14, 10, 2.2], ["left", 96, 8, 5.1], ["left", 30, 52, 7.6], ["left", 150, 18, 10.3],
  ["right", 22, 14, 3.4], ["right", 84, 34, 6.5], ["right", 12, 56, 9.2], ["right", 140, 10, 12.1],
];

export default function NavBar() {
  const { seriesPath, slug: viewedSeries } = useSeriesPath();
  const { current } = useSeries();
  // Members get the extra menu row to their own feedback threads; a visitor has
  // no threads to read (there is no account for an answer to land in).
  const { isLoggedIn } = useAuth();
  const transfersVisible = useTransfersVisible();
  // The games page is not public yet (hooks/useGamesVisible.js).
  const gamesVisible = useGamesVisible();
  // …and neither has a member who has never written one. "Your messages" only
  // earns its row once there is a message in it, otherwise it is a row that
  // leads to an empty page.
  const [hasThreads, setHasThreads] = useState(false);
  // Same question for stewarding: "My reports" is worth a row once somebody is
  // actually in a report — either one they filed or one that names them.
  const [hasReports, setHasReports] = useState(false);
  // One state machine, so open/closing can never contradict each other:
  // "closed" -> "open" (panel mounts, drop-in plays) -> "closing" (stays
  // mounted while the drop-out plays) -> "closed" (unmount). Tapping the
  // burger mid-close reopens straight from "closing".
  const [menu, setMenu] = useState("closed");
  const open = menu === "open";
  const closing = menu === "closing";
  const location = useLocation();

  // Cars on track right now, for the dot on the Live item. Its own tiny endpoint
  // rather than the timing board (that is the whole grid, and this runs on every
  // page of the site). 45s is plenty: the point is "there is something on", not
  // a live feed. Paused while the tab is in the background (see useVisiblePoll)
  // — the dot is only worth a request when somebody can see it.
  // The series is the reset key: the bar stays mounted across a series switch
  // now, and the other series' race server is a different answer.
  const [liveNow, setLiveNow] = useState(0);
  // Whether the series' race server is up with a session loaded at all, even
  // with nobody on it: a special event greys its Live item out until race
  // night, but not while its server is already open for practice.
  const [serverUp, setServerUp] = useState(false);
  useVisiblePoll(
    (alive) => {
      api
        .liveStatus()
        .then((d) => {
          if (!alive()) return;
          setLiveNow(d?.onTrack || 0);
          setServerUp(!!d?.session);
        })
        // A decoration must never make noise: unreachable simply means no dot.
        .catch(() => {
          if (!alive()) return;
          setLiveNow(0);
          setServerUp(false);
        });
    },
    45_000,
    true,
    viewedSeries
  );

  // Asked the moment the menu opens, and only for a member — a menu row is not
  // a reason to hit the API on every page load for every visitor. Re-asked on
  // each open while the answer is still "none", so the row turns up right after
  // somebody writes their first one; once it is there it stays for the session.
  useEffect(() => {
    if (!open || !isLoggedIn || hasThreads) return;
    let alive = true;
    api
      .myFeedback()
      .then((d) => alive && setHasThreads((d?.items || []).length > 0))
      // A missing row is the quiet failure here, which is the right one.
      .catch(() => {});
    return () => { alive = false; };
  }, [open, isLoggedIn, hasThreads]);

  // Same shape, same reasoning. Two small reads on the first open of the menu
  // for a signed-in member, and none at all for a visitor.
  useEffect(() => {
    if (!open || !isLoggedIn || hasReports || !REPORTS_OPEN_TO_MEMBERS) return;
    let alive = true;
    api
      .myReports()
      .then((d) => alive && setHasReports((d?.reports || []).length > 0))
      .catch(() => {});
    return () => { alive = false; };
  }, [open, isLoggedIn, hasReports]);

  const openMenu = () => setMenu("open");
  // Functional update: only an OPEN menu starts closing, so a stray second
  // call (scrim + button both firing, ghost clicks) can't restart the exit.
  const closeMenu = () => setMenu((m) => (m === "open" ? "closing" : m));
  // Unmount when the drop-out finishes. The animationend event is the real
  // signal; the timer is a backstop for when the animation never runs
  // (reduced motion, lite graphics mode) — slightly longer than the 0.2s
  // animation so it never cuts off the last frame.
  const finishClose = () => setMenu((m) => (m === "closing" ? "closed" : m));
  useEffect(() => {
    if (!closing) return;
    const t = setTimeout(finishClose, 300);
    return () => clearTimeout(t);
  }, [closing]);

  // Escape closes the menu, like every other overlay on the site.
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") closeMenu();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // Hold the page still behind the open menu. Without this the content kept
  // scrolling under the panel, which on a phone reads as the menu sliding
  // around. Reinstating the previous overflow (rather than clearing it) keeps
  // this safe if another overlay ever locks scrolling at the same time.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  // The Attendance item only earns its nav slot while a race is actually
  // taking answers: the sign-up window is open (always, when no window is
  // configured) and the result isn't saved yet. Checked per series, and
  // re-checked on every route change so saving a result or a window opening
  // is picked up on the next click without a reload.
  // Seeded from the last known answer (localStorage) so a reload doesn't
  // flash the item in or out while the request is in flight.
  const seriesSlug = location.pathname.startsWith("/s/") ? location.pathname.split("/")[2] : "";
  const attCacheKey = `nav-attendance-open:${seriesSlug}`;
  const [attendanceOpen, setAttendanceOpen] = useState(() => {
    try { return localStorage.getItem(attCacheKey) === "1"; } catch { return false; }
  });
  // Switching series: show that series' remembered answer until the fresh one lands.
  useEffect(() => {
    try { setAttendanceOpen(localStorage.getItem(attCacheKey) === "1"); } catch { /* private mode */ }
  }, [attCacheKey]);
  useEffect(() => {
    let alive = true;
    api.attendanceOpen()
      .then((r) => {
        if (!alive) return;
        setAttendanceOpen(!!r?.open);
        try { localStorage.setItem(attCacheKey, r?.open ? "1" : "0"); } catch { /* private mode */ }
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [attCacheKey, location.pathname]);

  // The Sign-up item: the same idea for the coming season's sign-up, which an
  // admin opens for one series at a time (lib/teamSignups.js). Re-checked when
  // the series changes; it stays open for weeks, so that is often enough.
  const signupCacheKey = `nav-season-signup-open:${seriesSlug}`;
  const [seasonSignupOpen, setSeasonSignupOpen] = useState(() => {
    try { return localStorage.getItem(signupCacheKey) === "1"; } catch { return false; }
  });
  useEffect(() => {
    let alive = true;
    try { setSeasonSignupOpen(localStorage.getItem(signupCacheKey) === "1"); } catch { /* private mode */ }
    api.teamSignup()
      .then((r) => {
        if (!alive) return;
        setSeasonSignupOpen(!!r?.open);
        try { localStorage.setItem(signupCacheKey, r?.open ? "1" : "0"); } catch { /* private mode */ }
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [signupCacheKey]);

  const isEvent = current?.kind === "event";
  const { race: eventRace, phase: eventPhase } = useEventRace(isEvent);
  const eventSignedUp = useMyEventEntry(isEvent && eventPhase !== "after" ? eventRace?.id : null);
  // An event has no home page of the league's kind to carry the Report button,
  // so on its evening and the two days after, the menu does.
  const eventReport =
    isEvent && isLoggedIn && REPORTS_OPEN_TO_MEMBERS && eventRace && reportsWindowOpen(eventRace.date)
      ? [{ to: reportsPath({ nw: true, raceId: eventRace.id }), label: "Report" }]
      : [];
  const links = isEvent
    ? [...eventNavLinks(seriesPath, eventRace, eventPhase, eventSignedUp, serverUp), ...eventReport]
    : navLinks(seriesPath).filter(
        (l) =>
          (l.label !== "Attendance" || attendanceOpen) &&
          (l.label !== "Sign-up" || seasonSignupOpen) &&
          (l.label !== "Games" || gamesVisible)
      );
  // Reserve drivers only, and only until they have looked or applied.
  const seats = useReserveSeats();
  // Handed to GlobalSearch so its expanded field + dropdown line up their left
  // edge with the "Live" nav item.
  const liveRef = useRef(null);
  // The gliding active-page line of the desktop nav (follows `.is-active`),
  // measured without the items' side padding so it is as wide as the label.
  const desktopNavRef = useRef(null);
  const navLine = useSlidingHighlight(desktopNavRef, [location.pathname], { trimX: true });

  // Close the mobile menu whenever the route changes — animated, like a tap on
  // the burger. `open` is read from the render where the path changed, which is
  // exactly the state we want to act on, so it stays out of the dep list.
  useEffect(() => {
    if (open) closeMenu();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

  // A link to the page you are already on leaves the path as it is, so the
  // effect above never hears of it and the menu stayed open: the profile chip
  // tapped on your profile, Drivers on the drivers' table. Those close here.
  const closeOnLinkHere = (e) => {
    const a = e.target.closest?.("a[href]");
    if (a && new URL(a.href).pathname === location.pathname) closeMenu();
  };

  // Season pages are matched with the series prefix stripped, so the docked
  // season pill follows the same pages inside every series.
  const pathNoSeries = location.pathname.replace(/^\/s\/[^/]+/, "") || "/";
  const onSeasonPage = SEASON_PAGES.some((p) => pathNoSeries.startsWith(p));

  // The docked season pill mounts visible (a CSS keyframe handles its fade-in);
  // on leaving a season page we keep it mounted for one beat with `shown:false`
  // so the .is-hidden fade-out can play, then unmount (see .nav-season-dock in
  // index.css; lite mode skips both animations).
  const [dock, setDock] = useState({ render: onSeasonPage, shown: onSeasonPage });
  useEffect(() => {
    if (onSeasonPage) {
      setDock({ render: true, shown: true });
      return;
    }
    setDock((d) => ({ ...d, shown: false }));
    const t = setTimeout(() => setDock({ render: false, shown: false }), 300);
    return () => clearTimeout(t);
  }, [onSeasonPage]);

  // What the PHONE menu shows is decided when it opens and then holds still
  // until the panel is gone.
  //
  // Tapping a row navigates at once, and the menu closes from an effect on the
  // path — so in the render where the route changed the panel is still fully
  // open and has not begun its exit. The season row appeared right there, in a
  // menu that was about to slide away, which reads as a glitch rather than as a
  // control arriving. Gating on "closing" is a beat too late for the same
  // reason; the gate has to be "the panel is on screen at all".
  const [menuSeason, setMenuSeason] = useState(onSeasonPage);
  useEffect(() => {
    if (menu !== "closed") return;
    setMenuSeason(onSeasonPage);
  }, [onSeasonPage, menu]);

  // No preview in the phone sheet: the rows are what it is for, and asking for
  // three tables every time the menu opens would cost more than it shows.
  const sheetPages = standingsPages(seriesPath, transfersVisible, false, current?.kind === "event");

  // Pulling the sheet down by its grip. It follows the finger straight, with
  // no React render per frame; let go far enough down and it closes from where
  // it is (its way-out animation has no start frame of its own, so it carries
  // on from the finger), otherwise it springs back up.
  const sheetRef = useRef(null);
  const grab = useRef(null);
  const grabStart = (e) => {
    if (closing) return;
    grab.current = { id: e.pointerId, y: e.clientY, dy: 0 };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const grabMove = (e) => {
    const g = grab.current;
    const sheet = sheetRef.current;
    if (!g || g.id !== e.pointerId || !sheet) return;
    g.dy = Math.max(0, e.clientY - g.y);
    sheet.style.transition = "none";
    sheet.style.transform = g.dy ? `translateY(${g.dy}px)` : "";
  };
  const grabEnd = () => {
    const g = grab.current;
    const sheet = sheetRef.current;
    grab.current = null;
    if (!g || !sheet) return;
    if (g.dy > 90) {
      closeMenu();
      return;
    }
    sheet.style.transition = "transform var(--t-base) var(--e-out)";
    sheet.style.transform = "";
  };

  return (
    <>
    {/* On a phone that lets the page run under its status bar (viewport-fit in
        index.html) the bar starts under the clock: --safe-top of padding, with
        the backdrop and the frost reaching up behind it. 0 everywhere else. */}
    <header className="sticky top-0 z-30 pt-[var(--safe-top)]">
      {/* Blurred, tinted backdrop for the bar only. Its bottom edge is masked
          out (nav-fade) so the bar melts into the page with no hard line. The
          84px height = 4px accent line + 80px (h-20) nav row. Lite mode swaps
          this for a solid page-coloured backdrop (see .nav-backdrop rules). */}
      <div aria-hidden className="nav-backdrop nav-fade pointer-events-none absolute inset-x-0 top-0 h-[var(--nav-h)] bg-card/95 backdrop-blur" />
      {/* The status bar's clock is white, so on the light theme it gets a dark
          band to sit on (only as tall as the status bar: nothing on a computer). */}
      <div aria-hidden className="nav-statusbar pointer-events-none absolute inset-x-0 top-0 h-[var(--safe-top)] bg-[#0b1220] dark:hidden" />
      {/* Frost in the winter weeks; nothing at all the rest of the year (see
          .nav-frost in index.css). */}
      <div aria-hidden className="nav-frost nav-fade pointer-events-none absolute inset-x-0 top-0 h-[var(--nav-h)]">
        {/* A few crystals that catch the light now and then, in both corners. */}
        {FROST_GLINTS.map(([side, x, y, delay], i) => (
          <span
            key={i}
            className={`nav-frost-glint ${x > 90 ? "is-far" : ""}`}
            style={{ [side]: x, top: `calc(${y}px + var(--safe-top))`, animationDelay: `${delay}s` }}
          />
        ))}
      </div>
      <div className="relative">
        {/* The 4px the accent line used to fill (it doubled as a scroll
            indicator) stay, so the bar keeps its 84px everything below is
            measured against. */}
        <div aria-hidden className="h-1" />
        <nav className="container-page flex h-20 items-center justify-between gap-3">
        {/* Logo + season pill share the left edge so the pill hugs the wordmark
            rather than floating out toward the centre. The line under the
            wordmark belongs to the SERIES switcher (nothing with one series —
            the series is page identity, so the control shows on every page). */}
        <div className="flex min-w-0 items-center">
          <div className="flex shrink-0 items-center gap-3">
            <NavLink to={seriesPath("")} className="shrink-0">
              <Logo size={46} />
            </NavLink>
            <span className="leading-tight">
              {/* The wordmark is the one thing here that can go: between lg
                  and xl the bar has no room for it next to the links, and the
                  logo says the same thing. */}
              <NavLink
                to={seriesPath("")}
                className="block text-base font-extrabold tracking-tight text-dark lg:hidden xl:block"
              >
                NABS Racing League
              </NavLink>
              <SeriesSwitcher />
            </span>
          </div>

          {/* On season-scoped pages the season switcher docks into the bar too
              (it stays on the Home ticker line as before). From lg up, which is
              exactly where the burger menu — the only other place it lives —
              disappears: at xl it left the 1024–1280 range with no way to change
              season at all on the standings and races pages. The compact pill is
              about 120px and the bar has roughly 195px spare at 1100px, so it
              fits the range it was being kept out of. Phones still get it in the
              burger menu. */}
          {dock.render && (
            <div className={`nav-season-dock ml-3 hidden shrink-0 lg:flex ${dock.shown ? "" : "is-hidden"}`}>
              <SeasonPicker compact />
            </div>
          )}
        </div>

        {/* Desktop nav — the pink line under the active page GLIDES between
            the items instead of jumping (one absolutely-positioned line
            follows whichever item carries `.is-active`). */}
        <div ref={desktopNavRef} className="relative hidden shrink-0 items-center gap-0.5 lg:flex xl:gap-1">
          {navLine && <NavGlideLine box={navLine} />}
          {links.map((l) =>
            l.standings ? (
              <StandingsNav key="standings" seriesPath={seriesPath} />
            ) : l.disabled ? (
              <span key={l.label} className="flex items-center gap-1.5 whitespace-nowrap px-2 py-2 text-[13px] font-semibold text-faint xl:px-3 xl:text-sm">
                {l.label}
                {l.hint && <span className="font-mono text-[11px] font-bold uppercase">{l.hint}</span>}
              </span>
            ) : (
              <NavLink
                key={l.to}
                to={l.to}
                end={l.end}
                className={({ isActive }) =>
                  desktopLinkClass({ isActive: isActive || l.alsoActiveOn === location.pathname })
                }
                ref={l.label === "Live" ? liveRef : undefined}
                data-tour={l.tour}
                title={l.label === "Live" && liveNow ? `${liveNow} on track right now` : undefined}
              >
                {l.label}
                {/* The one thing on the site that says a session is happening.
                    Keyed on cars actually ON TRACK, not on "a server answered":
                    the league's practice server is up around the clock, so a
                    connection-based marker would be lit permanently and mean
                    nothing.
                    It is the plain count in the site's own "label + number"
                    style — the same shape the Races page uses for its session
                    tabs. A pulsing dot was tried and thrown out: it is the
                    generic dashboard cliché, and it says less than the number
                    does. Fourteen cars out is the interesting fact. */}
                {l.label === "Live" && liveNow > 0 && (
                  <span className="ml-1.5 font-mono text-[11px] font-bold tabular-nums opacity-70">{liveNow}</span>
                )}
                {l.label === "Live" && liveNow > 0 && <span className="sr-only"> ({liveNow} on track)</span>}
                {/* Same shape as Live's count, for the same reason: the number
                    is the interesting fact, not a dot. It is brand-coloured and
                    breathes because unlike cars on track this is something the
                    reader can ACT on, and it is gone the moment they have. The
                    glow is opacity only — the sliding highlight measures these
                    items with getBoundingClientRect, so anything that moves or
                    scales here would drag the line around with it. */}
                {l.label === "Attendance" && seats.show && (
                  <span className="glow-pulse ml-1.5 font-mono text-[11px] font-bold tabular-nums text-brand">
                    {seats.openCount}
                  </span>
                )}
                {l.label === "Attendance" && seats.show && (
                  <span className="sr-only">
                    {" "}
                    ({seats.openCount === 1 ? "a seat is free" : `${seats.openCount} seats are free`})
                  </span>
                )}
              </NavLink>
            )
          )}
          {/* Global search sits just left of the profile chip; expanded, it
              reaches left to the "Live" item (liveRef) and its dropdown matches. */}
          <GlobalSearch className="ml-1 mr-1" alignLeftRef={liveRef} />
          <AuthControl />
          {/* The bell replaced the gear here; Settings lives inside its menu. */}
          <NotificationBell className="ml-1 h-9 w-9" />
        </div>

        {/* Mobile controls */}
        <div className="flex items-center gap-1 lg:hidden">
          <NotificationBell className="h-10 w-10" />
          <button
            onClick={() => (open ? closeMenu() : openMenu())}
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            data-tour="nav-burger"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-dark transition hover:bg-surface2"
          >
            {open ? (
              <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            )}
          </button>
        </div>
      </nav>
      </div>

      {/* Mobile menu: a sheet that comes up from the bottom edge and OVERLAYS
          the page (fixed, so the content underneath stays put), with a soft
          scrim above it. Tapping the scrim or a link closes it, and so does
          pulling the sheet down by its top. Both slide/fade in and back out
          again (see .nav-scrim / .nav-sheet and their .is-closing variants);
          `closing` is what keeps the panel mounted long enough for the way out
          to be seen. */}
      {menu !== "closed" && (
        <div className="lg:hidden">
          {/* pointer-events-none while closing: the fading scrim must not eat
              the very next tap (which used to make the page feel dead for a
              beat after closing — and a tap ON it re-armed the close). */}
          <button
            type="button"
            aria-label="Close menu"
            onClick={closeMenu}
            className={`nav-scrim fixed inset-x-0 bottom-0 top-[var(--nav-h)] z-20 bg-ink/40 backdrop-blur-sm ${closing ? "is-closing pointer-events-none" : ""}`}
          />
          {/* Sized to show the whole menu at once on a phone: it may reach up
              to just under the bar, and the rows are tight enough to end above
              the tab bar. Only a small screen still scrolls it. */}
          <div
            ref={sheetRef}
            onAnimationEnd={(e) => closing && e.target === e.currentTarget && finishClose()}
            onClick={closeOnLinkHere}
            className={`nav-drop nav-sheet fixed inset-x-0 bottom-0 z-30 max-h-[calc(100dvh-88px)] overflow-y-auto overscroll-contain rounded-t-3xl bg-card shadow-lift ${closing ? "is-closing pointer-events-none" : ""}`}
          >
            <div className="container-page flex flex-col pb-[calc(0.75rem+var(--bnav))]">
              {/* The grip and the title stay put while the sheet scrolls, and
                  are what you pull to send it away. touch-none: the finger
                  moves the sheet here, not the page. */}
              <div
                className="sticky top-0 z-30 -mx-1 touch-none bg-card px-1 pb-1 pt-2"
                onPointerDown={grabStart}
                onPointerMove={grabMove}
                onPointerUp={grabEnd}
                onPointerCancel={grabEnd}
              >
                <div aria-hidden className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-border" />
                <div className="px-1 font-display text-lg font-black uppercase tracking-tight text-dark">Menu</div>
              </div>

              {/* You-stuff first, on ONE row: profile chip left, search right.
                  The chip keeps its natural width (name truncates via its own
                  max-w), the search field takes the rest of the line. */}
              {/* relative z-20: every row of this menu slides in with its own
                  transform (nav-item-in), which makes each one a layer of its
                  own — and the search results, inside this row's layer, were
                  painted underneath the rows that come after it. The season
                  row below gets z-10 for its own menu, and stays under this. */}
              <div className="relative z-20 mt-2 flex items-center gap-2">
                <AuthControl mobile={false} />
                <div className="min-w-0 flex-1">
                  <GlobalSearch mobile />
                </div>
              </div>

              {/* No series switcher here — the one under the wordmark in the bar
                  covers that on every page. Only the season filter docks in,
                  and only on season-scoped pages (phones have no other one). */}
              {menuSeason && (
                <>
                  <MobileMenuLabel>Season</MobileMenuLabel>
                  <div className="relative z-10 px-2 py-1">
                    <SeasonPicker onPick={closeMenu} />
                  </div>
                </>
              )}

              {!isEvent && (
                <>
                  <MobileMenuLabel>Standings</MobileMenuLabel>
                  {sheetPages.map((pg) => (
                    <SheetRow key={pg.title} to={pg.to} Icon={pg.Icon} title={pg.title} sub={pg.sub} />
                  ))}
                </>
              )}

              <MobileMenuLabel>{isEvent ? "Event" : "League"}</MobileMenuLabel>
              {/* Four to a row: with three the last row sat behind the tab bar. */}
              <div className="grid grid-cols-4 gap-2 pt-1">
                <SheetTile to={seriesPath("")} end alsoActiveOn="/" Icon={House} label={isEvent ? "Event" : "Home"} />
                {isEvent && eventPhase === "after" && eventRace && (
                  <>
                    <SheetTile to={seriesPath(`/races?race=${eventRace.id}`)} Icon={Flag} label="Results" hint="The full order" />
                    <SheetTile to={seriesPath(`/recap/${eventRace.id}`)} Icon={Trophy} label="Replay" hint="Lap by lap" />
                  </>
                )}
                {isEvent && eventPhase !== "after" && (
                  <SheetTile to={seriesPath(eventEntryPath(eventPhase, eventSignedUp))} Icon={CalendarCheck} label={eventEntryLabel(eventPhase, eventSignedUp)} hint={eventSignedUp ? "Your car, who is in" : "Sign up, who is in"} />
                )}
                {!isEvent && <SheetTile to={seriesPath("/races")} Icon={Flag} label="Races" hint="Calendar & results" />}
                {!isEvent && attendanceOpen && (
                  <SheetTile
                    to={seriesPath("/attendance")}
                    Icon={CalendarCheck}
                    label="Attendance"
                    hint={seats.show ? (seats.openCount === 1 ? "A seat is free" : `${seats.openCount} seats are free`) : "Race sign-up"}
                    badge={
                      seats.show ? (
                        <span className="glow-pulse absolute -right-2 -top-1 font-mono text-[11px] font-bold tabular-nums text-brand">
                          {seats.openCount}
                          <span className="sr-only"> {seats.openCount === 1 ? "seat free" : "seats free"}</span>
                        </span>
                      ) : null
                    }
                  />
                )}
                {!isEvent && seasonSignupOpen && (
                  <SheetTile to={seriesPath("/season-signup")} Icon={Users} label="Sign-up" hint="Next season" />
                )}
                <SheetTile
                  to={seriesPath("/live")}
                  Icon={Radio}
                  label="Live"
                  hint={liveNow > 0 ? `${liveNow} on track right now` : "Live timing"}
                  badge={
                    liveNow > 0 ? (
                      <span className="absolute -right-2.5 -top-1 min-w-[1.1rem] rounded-full bg-brand px-1 text-center font-mono text-[10px] font-bold leading-[1.1rem] tabular-nums text-ink">
                        {liveNow}
                        <span className="sr-only"> on track</span>
                      </span>
                    ) : null
                  }
                />
                {!isEvent && <SheetTile to="/news" Icon={Newspaper} label="News" hint="Race reports & stories" />}
                {!isEvent && gamesVisible && <SheetTile to="/games" Icon={Grid} label="Games" hint="Daily puzzles & 1v1 duels" />}
                <SheetTile to="/downloads" Icon={FileText} label="Race Info" hint="Rules & downloads" />
                <SheetTile to="/help" Icon={CircleHelp} label="Help" hint="Checksums, kicks, sign-up" />
                {/* The phone's way to the feedback panel: the floating button in
                    the corner is desktop-only, so this square is what opens it here. */}
                <SheetTile
                  Icon={MessageSquare}
                  label="Feedback"
                  hint="Report a bug or an idea"
                  onClick={() => {
                    closeMenu();
                    openFeedback();
                  }}
                />
                {isLoggedIn && hasThreads && (
                  <SheetTile to="/feedback" Icon={Mail} label="Messages" hint="What the admins replied" />
                )}
                {/* Stewarding, on a phone. The corner button is desktop-only, and
                    a race night is the one evening the whole grid is on phones.
                    With reports of your own it opens the list (which has its own
                    "Report an incident"), without it goes straight to the form. */}
                {isLoggedIn && REPORTS_OPEN_TO_MEMBERS && (
                  <SheetTile
                    to={hasReports ? "/reports" : reportsPath({ nw: true })}
                    Icon={TriangleAlert}
                    label="Stewarding"
                    hint={hasReports ? "Report an incident, or see yours" : "Report an incident, privately"}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </header>
    <BottomNav seriesPath={seriesPath} liveNow={liveNow} onTap={closeMenu} event={isEvent ? { race: eventRace, phase: eventPhase, signedUp: eventSignedUp } : null} />
    </>
  );
}
