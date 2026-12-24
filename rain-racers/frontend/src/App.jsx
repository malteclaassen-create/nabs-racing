import { useEffect, useRef, useState, lazy, Suspense } from "react";
import { Routes, Route, NavLink, Link, Navigate, useLocation, useNavigate, matchPath } from "react-router-dom";
import { SiteProvider, useSite } from "./site.jsx";
import { api } from "./api.js";
import { Logo, Loading, SocialIcon } from "./components/ui.jsx";
import Overview from "./pages/Overview.jsx";
import SeriesHome from "./pages/SeriesHome.jsx";
import Drivers from "./pages/Drivers.jsx";
import DriverPage from "./pages/DriverPage.jsx";
import Teams from "./pages/Teams.jsx";
import Races from "./pages/Races.jsx";
import RacePage from "./pages/RacePage.jsx";
import Transfers from "./pages/Transfers.jsx";
import Liveries from "./pages/Liveries.jsx";
import Live from "./pages/Live.jsx";
import Info from "./pages/Info.jsx";
import History from "./pages/History.jsx";
import Register from "./pages/Register.jsx";
import NotFound from "./pages/NotFound.jsx";
import { useRainTransition, RainOverlay, setTransitionPrefs, useTransitionPrefs, TRANSITION_STYLES } from "./components/RainTransition.jsx";
import { usePrefs, changePref, loadPrefs, resetPrefs } from "./prefs.js";
import DiscordButton from "./components/DiscordButton.jsx";
import PhoneMenu from "./components/PhoneMenu.jsx";
import DraftTag from "./components/DraftTag.jsx";

// Only the admin ever opens it, so visitors never download it.
const Admin = lazy(() => import("./admin/Admin.jsx"));

const linkClass = ({ isActive }) =>
  `whitespace-nowrap rounded-full px-3 py-1.5 text-sm font-black uppercase italic tracking-wide transition ${isActive ? "bg-accent text-accent-ink" : "text-muted hover:text-ink"}`;

// The pages of the series being looked at.
function useSeriesLinks() {
  const { seriesPath, series } = useSite();
  if (!series) return [];
  return [
    { to: seriesPath("/drivers"), label: "Standings" },
    ...(series.hasTeams ? [{ to: seriesPath("/teams"), label: "Teams" }] : []),
    { to: seriesPath("/races"), label: "Races" },
    ...(series.hasTeams ? [{ to: seriesPath("/transfers"), label: "Transfers" }] : []),
    { to: seriesPath("/liveries"), label: "Liveries" },
  ];
}

function Avatar({ user }) {
  return user.avatar ? (
    <img src={user.avatar} alt="" className="h-8 w-8 rounded-full border border-line" />
  ) : (
    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-line text-xs font-bold">{user.name[0]}</span>
  );
}

// The member's settings: what they set is kept on their account, so it
// follows them to every device they sign in on.
// A row of buttons, the picked one lit. `options` are [value, label].
// `wide`: the value whose button takes a whole row (the "default" one).
function Choice({ label, value, options, onPick, wide }) {
  const inRows = options.filter(([id]) => id !== wide).length;
  return (
    <fieldset>
      <legend className="label mb-1.5">{label}</legend>
      <div className={`grid gap-1.5 ${inRows === 2 ? "grid-cols-2" : "grid-cols-3"}`}>
        {options.map(([id, name]) => (
          <button
            key={id ?? "default"}
            type="button"
            aria-pressed={value === id}
            onClick={() => value !== id && onPick(id)}
            className={`rounded-lg border px-2 py-1.5 text-xs font-semibold ${
              value === id ? "border-accent bg-accent text-accent-ink" : "border-line hover:border-ink"
            } ${id === wide ? "col-span-full" : ""}`}
          >
            {name}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function MemberSettings({ onSignOut }) {
  const { me, reload, seriesList } = useSite();
  const { siteStyle } = useTransitionPrefs();
  const prefs = usePrefs();
  const [error, setError] = useState(null);
  const label = (id) => TRANSITION_STYLES.find(([s]) => s === id)?.[1] ?? id;
  const pick = (key) => async (value) => {
    setError(null);
    try {
      await changePref(key, value);
    } catch (err) {
      setError(err.message);
    }
  };
  const running = seriesList.filter((s) => !s.archived);

  return (
    <div className="space-y-4 text-sm">
      <div className="flex items-center gap-3">
        <Avatar user={me.user} />
        <div className="min-w-0">
          <div className="truncate font-bold">{me.user.name}</div>
          {me.user.driver ? (
            <Link to={`/drivers/${me.user.driver.id}`} className="text-xs text-muted hover:text-ink">
              Driver: {me.user.driver.name}
            </Link>
          ) : (
            <div className="text-xs text-muted">No driver yet</div>
          )}
          {me.user.canRegister && (
            <Link to="/register" className="text-xs font-semibold underline hover:text-ink">
              {me.user.registration === "PENDING" ? "Registration waiting" : me.user.driver ? "Add your Steam id" : "Register as a driver"}
            </Link>
          )}
        </div>
      </div>
      <Choice
        label="Page transition"
        value={prefs.pageTransition}
        wide={null}
        options={[[null, `Site default (${label(siteStyle)})`], ...TRANSITION_STYLES]}
        onPick={pick("pageTransition")}
      />
      <Choice
        label="Background rain"
        value={prefs.backgroundRain}
        options={[
          ["moving", "Moving"],
          ["still", "Still"],
          ["off", "Off"],
        ]}
        onPick={pick("backgroundRain")}
      />
      <Choice
        label="Animations"
        value={prefs.motion}
        options={[
          ["full", "Full"],
          ["calm", "Calm"],
        ]}
        onPick={pick("motion")}
      />
      <Choice
        label="Clock"
        value={prefs.clock}
        options={[
          ["24h", "20:00"],
          ["12h", "8:00 PM"],
        ]}
        onPick={pick("clock")}
      />
      {running.length > 1 && (
        <label className="block">
          <span className="label mb-1.5 block">My series (the site opens on it)</span>
          <select className="input py-1.5 text-xs" value={prefs.homeSeries ?? ""} onChange={(e) => pick("homeSeries")(e.target.value || null)}>
            <option value="">The last one I looked at</option>
            {running.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && <p className="text-xs text-red-300">{error}</p>}
      <button
        type="button"
        className="w-full rounded-lg border border-line px-3 py-1.5 text-xs text-muted hover:border-red-400/60 hover:text-red-300"
        onClick={async () => {
          await api.post("/auth/logout");
          resetPrefs();
          onSignOut?.();
          reload();
        }}
      >
        Sign out
      </button>
    </div>
  );
}

function Account({ floating }) {
  const { me } = useSite();
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  // a click outside or Escape closes it
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => !box.current?.contains(e.target) && setOpen(false);
    const esc = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  if (me.user) {
    // in the phone menu the settings show in place
    if (!floating) return <MemberSettings />;
    return (
      <div ref={box} className="relative">
        <button
          type="button"
          aria-haspopup="true"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="flex items-center gap-2 rounded-full py-0.5 pl-0.5 pr-2 hover:bg-white/5"
        >
          <Avatar user={me.user} />
          <span className="hidden text-sm font-semibold xl:inline">{me.user.name}</span>
          <svg viewBox="0 0 20 20" className={`h-4 w-4 text-muted transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true">
            <path fill="currentColor" d="M5.3 7.3a1 1 0 0 1 1.4 0L10 10.6l3.3-3.3a1 1 0 1 1 1.4 1.4l-4 4a1 1 0 0 1-1.4 0l-4-4a1 1 0 0 1 0-1.4z" />
          </svg>
          <span className="sr-only">Your settings</span>
        </button>
        {open && (
          <div className="absolute right-0 top-full z-40 mt-2 w-72 rounded-xl border border-line bg-bg p-4 shadow-[0_20px_50px_-15px_rgba(0,0,0,0.9)]">
            <MemberSettings onSignOut={() => setOpen(false)} />
          </div>
        )}
      </div>
    );
  }
  return (
    <DiscordButton className="px-3 py-1.5" floating={floating}>
      Sign in
    </DiscordButton>
  );
}

// Which series the series pages show. Switching keeps the page you are on
// (standings stay standings), on the other series. (On a phone the menu
// picks the series by their banners, see PhoneMenu.)
function SeriesSwitcher() {
  const { seriesList, series } = useSite();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const ref = useRef(null);
  useEffect(() => {
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);
  if (!series) return null;
  // the running series, and an archived one while it is being looked at
  const shown = seriesList.filter((s) => !s.archived || s.slug === series.slug);
  const sub = matchPath("/series/:slug/:page/*", location.pathname)?.params.page;
  const go = (slug) => {
    setOpen(false);
    navigate(`/series/${slug}${sub ? `/${sub}` : ""}`);
  };
  const dot = (s) => <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color || "rgb(var(--ink))" }} />;

  if (shown.length < 2) {
    return (
      <NavLink to={`/series/${series.slug}`} end className={linkClass}>
        <span className="inline-flex items-center gap-2">
          {dot(series)}
          {series.name}
        </span>
      </NavLink>
    );
  }
  return (
    <div className="relative" ref={ref}>
      <button
        className="inline-flex max-w-[16rem] items-center gap-2 whitespace-nowrap rounded-full border border-line px-3 py-1.5 text-sm font-black uppercase italic hover:border-ink"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="listbox"
      >
        {dot(series)}
        <span className="truncate">{series.name}</span>
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.5">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <ul className="absolute left-0 top-full z-40 mt-2 min-w-[220px] overflow-hidden rounded-xl border border-line bg-card py-1 shadow-2xl" role="listbox">
          {shown.map((s) => (
            <li key={s.slug}>
              <button
                onClick={() => go(s.slug)}
                className={`flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm hover:bg-white/5 ${s.slug === series.slug ? "font-bold" : ""}`}
                role="option"
                aria-selected={s.slug === series.slug}
              >
                {dot(s)}
                <span className="flex-1">{s.name}</span>
                {s.draft ? <DraftTag /> : s.archived ? <span className="text-xs text-muted">archived</span> : s.schedule && <span className="text-xs text-muted">{s.schedule}</span>}
              </button>
            </li>
          ))}
          <li className="mt-1 border-t border-line">
            <Link to="/history" onClick={() => setOpen(false)} className="block px-4 py-2.5 text-sm text-muted hover:bg-white/5 hover:text-ink">
              Past series &amp; seasons →
            </Link>
          </li>
        </ul>
      )}
    </div>
  );
}

function NavBar() {
  const { settings } = useSite();
  const seriesLinks = useSeriesLinks();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);
  const tail = [...(settings?.liveEnabled ? [{ to: "/live", label: "Live" }] : []), { to: "/history", label: "History" }, { to: "/info", label: "Race Info" }];
  // a touch more weight once the page scrolls under the bar
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className={`sticky top-0 z-30 border-b md:backdrop-blur-md transition-[background-color,border-color,box-shadow] duration-300 ${
        scrolled ? "border-line bg-bg/95 md:bg-bg/90 shadow-[0_10px_30px_-15px_rgba(0,0,0,0.9)]" : "border-transparent bg-bg/85 md:bg-bg/60"
      }`}
    >
      <div className="page flex h-16 items-center gap-3">
        <Link to="/" className="group flex shrink-0 items-center gap-3">
          <span className="transition-transform duration-500 group-hover:rotate-[-20deg]">
            <Logo size={40} />
          </span>
          <span className="display text-xl">{settings?.leagueName ?? ""}</span>
        </Link>
        <nav className="ml-3 hidden items-center gap-1 lg:flex">
          <SeriesSwitcher />
          {seriesLinks.map((l) => (
            <NavLink key={l.to} to={l.to} className={linkClass}>
              {l.label}
            </NavLink>
          ))}
          {seriesLinks.length > 0 && <span className="mx-1 h-5 w-px bg-line" />}
          {tail.map((l) => (
            <NavLink key={l.to} to={l.to} className={linkClass}>
              {l.label}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto hidden lg:block">
          <Account floating />
        </div>
        <button className="ml-auto rounded-lg border border-line p-2 lg:hidden" aria-label="Menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
          </svg>
        </button>
      </div>
      {open && <PhoneMenu seriesLinks={seriesLinks} account={<Account />} />}
    </header>
  );
}

function Footer() {
  const { settings } = useSite();
  return (
    <footer className="mt-16 border-t border-line">
      <div className="page flex flex-col gap-3 py-8 text-sm text-muted sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <Logo size={28} />
          <span>
            © {new Date().getFullYear()} {settings?.leagueName}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <Link to="/register" className="hover:text-ink">
            Register
          </Link>
          {settings?.discordInvite && (
            <a href={settings.discordInvite} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 hover:text-ink">
              <SocialIcon name="discord" />
              Discord
            </a>
          )}
          {settings?.youtubeUrl && (
            <a href={settings.youtubeUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 hover:text-ink">
              <SocialIcon name="youtube" />
              YouTube
            </a>
          )}
          <Link to="/admin" className="hover:text-ink">
            Admin
          </Link>
        </div>
      </div>
    </footer>
  );
}

// A series' own page, once the series are in: an address no series has (or
// one that is not public yet, for a visitor) is not found, not loading.
function SeriesPage({ page }) {
  const { series, settings } = useSite();
  if (settings && !series) return <NotFound />;
  return page;
}

// Old flat addresses (/drivers, /races, ...) go to the same page of the
// series being looked at.
function ToSeries({ sub }) {
  const { series, seriesList } = useSite();
  if (!seriesList.length) return <Loading />;
  return <Navigate to={series ? `/series/${series.slug}${sub}` : "/"} replace />;
}

function Shell({ transition }) {
  const { settings } = useSite();
  // the page shown follows the address once the streaks cover the screen
  const { display, displayKey, phase, enter, style } = transition;
  useEffect(() => {
    if (settings?.leagueName) document.title = settings.leagueName;
  }, [settings?.leagueName]);
  // the admin's page transition (Settings), once the settings are in
  useEffect(() => {
    if (settings?.pageTransition) setTransitionPrefs(settings);
  }, [settings?.pageTransition, settings?.introLogo]);
  // A signed-in member's own settings (the menu under their name) come with
  // their account; signed out (or the session ran out), the defaults. (`me`
  // has loaded once the settings have: they come in together.)
  const { me } = useSite();
  const accountPrefs = me.user ? JSON.stringify(me.user.prefs ?? null) : null;
  useEffect(() => {
    if (!settings) return;
    if (accountPrefs) loadPrefs(JSON.parse(accountPrefs));
    else resetPrefs();
  }, [!!settings, accountPrefs]);
  // the pages are drawn again when a setting changes (the clock, say)
  usePrefs();

  return (
    <div className="flex min-h-screen flex-col">
      <NavBar />
      <main className="page flex-1 py-8 sm:py-10" style={{ "--enter": enter }}>
        {!settings ? (
          <Loading />
        ) : (
          <Suspense fallback={<Loading />}>
            {/* keyed on the page, so every page rises in (the admin's tabs
                stay one page, so the series picked there is kept) */}
            <div key={displayKey} className="page-in">
            <Routes location={display}>
              <Route path="/" element={<Overview />} />
              <Route path="/series/:slug" element={<SeriesPage page={<SeriesHome />} />} />
              <Route path="/series/:slug/drivers" element={<SeriesPage page={<Drivers />} />} />
              <Route path="/series/:slug/teams" element={<SeriesPage page={<Teams />} />} />
              <Route path="/series/:slug/races" element={<SeriesPage page={<Races />} />} />
              <Route path="/series/:slug/transfers" element={<SeriesPage page={<Transfers />} />} />
              <Route path="/series/:slug/liveries" element={<SeriesPage page={<Liveries />} />} />
              <Route path="/drivers" element={<ToSeries sub="/drivers" />} />
              <Route path="/teams" element={<ToSeries sub="/teams" />} />
              <Route path="/races" element={<ToSeries sub="/races" />} />
              <Route path="/drivers/:id" element={<DriverPage />} />
              <Route path="/races/:id" element={<RacePage />} />
              <Route path="/live" element={<Live />} />
              <Route path="/register" element={<Register />} />
              <Route path="/info" element={<Info />} />
              <Route path="/history" element={<History />} />
              <Route path="/admin/*" element={<Admin />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
            </div>
          </Suspense>
        )}
      </main>
      <Footer />
      <RainOverlay phase={phase} style={style} />
    </div>
  );
}

export default function App() {
  const location = useLocation();
  const transition = useRainTransition(location);
  // the site's data follows the page on screen, not the address
  return (
    <SiteProvider location={transition.display}>
      <Shell transition={transition} />
    </SiteProvider>
  );
}
