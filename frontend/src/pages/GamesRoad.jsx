import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowDown, ArrowRight, ArrowUp, Flag as FlagIcon, Trophy } from "lucide-react";
import { api } from "../api/client.js";
import { useApi } from "../hooks/useApi.js";
import Flag from "../components/Flag.jsx";
import { CardBar, DriverAvatar, ErrorBox, Field, Notice, Skeleton, TeamDot } from "../components/ui.jsx";
import { COUNTRIES } from "../data/countries.js";
import { CopyButton, gamesUrl } from "./GamesSkill.jsx";
import { useFold } from "./GamesBoard.jsx";
import { SignIn } from "./GamesGuess.jsx";
import { Circuit, RaceFilm, RaceResult, SeasonSoFar, TeamCar, TitleParty } from "./RoadRace.jsx";
import { useBroadcast } from "./roadBroadcast.jsx";
import { RoadLogo } from "./RoadLogo.jsx";
import { GoalResult, ScoreCard, SkillsCard, Training } from "./RoadTraining.jsx";
import { RivalCard, TrophyCabinet } from "./RoadTrophies.jsx";
import { motionOff } from "../hooks/motion.js";
import SlidingTabs from "../components/SlidingTabs.jsx";
import { ordinal, roadText, trendOf } from "./gamesPage.mjs";

// ---------------------------------------------------------------------------
// Road to F1 (/games?play=road): a career from karts to Formula 1, one choice
// at a time. Everything is worked out on the server (backend lib/roadToF1.js)
// and kept there, so a career goes on from any device. This page shows the step
// it is on and sends the number of the option picked.
// ---------------------------------------------------------------------------

const STYLE = {
  aggressive: { name: "Aggressive", text: "Quick on Saturdays, spectacular on Sundays, and sometimes in the wall." },
  technical: { name: "Technical", text: "Learns faster than the others and is at home in the rain." },
  consistent: { name: "Consistent", text: "Rarely the quickest, nearly always at the finish." },
};
const FIT = { 1: ["Suits your style", "text-ok"], 0: ["Neutral to drive", "text-light"], "-1": ["Fights your style", "text-bad"] };
const KIND = { win: "Winning team", balanced: "Balanced team", learn: "Teaching team" };

// A step that starts higher up than this (px) is behind the menu: scroll-mt-24.
export const UNDER_MENU = 96;

export const STEPS = { offers: Offers, training: Training, event: Story, outcome: Story, raceday: RaceDay, call: Call, recap: Recap, over: TheEnd };

export default function RoadGame({ canPlay }) {
  const loaded = useApi(useCallback(() => api.road(), []));
  const { reload } = loaded;
  const [step, setStep] = useState(null); // { n, career } after the last choice
  const [fresh, setFresh] = useState(false); // the form for a new career is open
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const top = useRef(null);
  const now = step || loaded.data;
  const career = now?.career;
  // While a race is still playing, everything around it stands as before: the
  // form or the list of years would give away how it ends.
  const [before, setBefore] = useState(null);
  const told = before && career?.film ? before : career;
  const reveal = useCallback(() => setBefore(null), []);

  const send = async (call) => {
    setBusy(true);
    setError(null);
    try {
      const next = await call();
      setBefore(next.career.film && next.career.phase !== "call" && !motionOff() ? career : null);
      setStep(next);
      setFresh(false);
      if (next.career.phase === "over") reload();
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const choose = (option, start) => send(() => api.roadChoose(now.n, option, start));
  const air = useBroadcast({ career: fresh ? null : career, step: now?.n, live: !!step && !motionOff(), onChoose: choose });
  // The next step begins at its top, not where the last button was, and not above
  // the driver either: with a race to plan, the choices would be out of sight.
  const n = step?.n;
  const watching = useRef(false); // the picture of a race looks after itself
  watching.current = !!air.view;
  useEffect(() => {
    if (n && !watching.current && top.current && top.current.getBoundingClientRect().top < UNDER_MENU) top.current.scrollIntoView({ block: "start" });
  }, [n]);

  let body;
  if (!now) body = loaded.error ? <ErrorBox message={loaded.error} onRetry={reload} /> : <Skeleton className="h-96 w-full rounded-xl" />;
  else if (!career || fresh) body = <NewDriver last={career?.me} canPlay={canPlay} busy={busy} onBegin={(d) => send(() => api.roadBegin({ ...d, n: now.n }))} onBack={career && (() => setFresh(false))} />;
  else {
    const Step = STEPS[career.phase];
    body = <Step key={now.n} live={!!step && !motionOff()} career={career} busy={busy} air={air} onChoose={choose} onShown={reveal} onAgain={() => setFresh(true)} />;
  }
  const playing = career && !fresh;

  return (
    <>
      <div className="min-w-0 space-y-5">
        <section className="card">
          <CardBar title="Road to F1" right={playing && <span className="font-mono text-xs font-bold tabular-nums text-light">{career.year}</span>} />
          {playing && <DriverStrip career={told} />}
          <div className="space-y-5 p-4 sm:p-6">
            <RoadTabs value="alone" />
            <div className="scroll-mt-24 space-y-5" ref={top}>
              {air.view}
              {body}
            </div>
            {error && <Notice kind="error">{error}</Notice>}
            {now && !canPlay && <SignIn />}
          </div>
        </section>
        {playing && career.phase !== "over" && told.history.length > 0 && <History career={told} />}
        {playing && career.phase !== "over" && (
          <button type="button" className="text-xs font-semibold text-light underline-offset-2 hover:text-dark hover:underline" onClick={() => setFresh(true)}>
            Start a new career
          </button>
        )}
      </div>
      <div className="min-w-0 space-y-5">
        {playing && <SkillsCard career={career} />}
        {playing && <ScoreCard score={told.score} />}
        {playing && <TrophyCabinet history={told.history} />}
        {playing && told.rival && <RivalCard rival={told.rival} />}
        {playing && <Records career={told} />}
        <BestCareers data={loaded.data} />
      </div>
    </>
  );
}

export function RoadTabs({ value }) {
  const navigate = useNavigate();
  return (
    <SlidingTabs
      value={value}
      onChange={(v) => navigate(`/games?play=road${v === "alone" ? "" : `&view=${v}`}`)}
      items={[{ key: "alone", label: "Alone" }, { key: "together", label: "Together" }]}
    />
  );
}

// --- the driver

// `children`: more to say or to pick for a career together, and its `action`.
export function NewDriver({ last, canPlay, busy, onBegin, onBack, children, action }) {
  const [name, setName] = useState(last?.name || "");
  const [number, setNumber] = useState(last ? String(last.number) : "");
  const [country, setCountry] = useState(last?.country || "");
  const [style, setStyle] = useState(last?.style || "");
  const ready = name.trim() && Number(number) >= 1 && Number(number) <= 99 && country && style;
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && canPlay) onBegin({ name, number: Number(number), country, style });
      }}
    >
      {!action && <p className="text-sm leading-relaxed text-medium">
        You are 15 and you own a kart. Sign contracts, make decisions and see how far you get: Formula 4, Formula 3, Formula 2, and a seat next to the best in the world. The game drives the races, you run the career.
      </p>}
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_7rem_minmax(0,1fr)]">
        <Field label="Surname">
          <input className="input" value={name} maxLength={16} autoComplete="off" onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Number">
          <input className="input" value={number} inputMode="numeric" placeholder="1 to 99" autoComplete="off" onChange={(e) => setNumber(e.target.value.replace(/\D/g, "").slice(0, 2))} />
        </Field>
        <Field label="Country">
          <select className="input" value={country} onChange={(e) => setCountry(e.target.value)}>
            <option value="">Choose</option>
            {COUNTRIES.map((c) => (
              <option key={c.code} value={c.code}>{c.name}</option>
            ))}
          </select>
        </Field>
      </div>
      <fieldset>
        <legend className="mb-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-medium">Driving style</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {Object.entries(STYLE).map(([key, s]) => (
            <label key={key} className={`cursor-pointer rounded-xl border p-4 transition focus-within:ring-2 focus-within:ring-brand ${style === key ? "border-brand bg-brand/10" : "border-border hover:border-brand/50"}`}>
              <input type="radio" name="style" className="sr-only" checked={style === key} onChange={() => setStyle(key)} />
              <span className="block text-sm font-bold text-dark">{s.name}</span>
              <span className="mt-1 block text-xs leading-relaxed text-light">{s.text}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {children}
      {onBack && !action && <p className="text-xs text-light">A new career ends the one you are in. It only goes on the list of best careers if you retire first.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-primary h-11 w-full px-6 sm:w-auto" disabled={!ready || !canPlay || busy}>{action || "Start the career"}</button>
        {onBack && <button type="button" className="btn-secondary h-11 w-full border border-border sm:w-auto" onClick={onBack}>Back</button>}
      </div>
    </form>
  );
}

export function DriverStrip({ career }) {
  const { me, totals } = career;
  return (
    <div className="flex flex-wrap overflow-hidden items-center gap-x-6 gap-y-3 border-b border-border px-4 py-3 sm:px-6">
      <div className="flex min-w-0 flex-1 basis-48 items-center gap-3">
        <span key={me.team} className="road-drive-in"><TeamCar color={me.color} team={me.team} number={me.number} kart={me.kart} className="h-11 w-28" /></span>
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-bold text-dark">
            <Flag code={me.country} w={18} h={13} />
            <span className="truncate">{me.name}</span>
          </div>
          <div className="truncate text-xs text-light">{me.age} years old, {me.team || "no team yet"}</div>
        </div>
        <RoadLogo team={me.team} size={30} />
      </div>
      <dl className="flex flex-wrap gap-x-5 gap-y-2">
        <Stat label="F1 wins" value={totals.wins} />
        <Stat label="Titles" value={totals.titles} />
      </dl>
      <div className="w-full">
        <dl className="grid grid-cols-3 gap-x-4 sm:gap-x-6">
          <Meter label="Skill" value={me.ovr.toFixed(1)} to={me.ovr} />
          <Meter label="Form" value={signed(me.form)} from={50} to={50 + me.form * 8} bad={me.form < 0} />
          <Meter label="Fame" value={me.fame} note={me.known} to={me.fame} />
        </dl>
        <p className="mt-2 text-xs leading-relaxed text-light">Form is added to your skill in the races and starts at zero every season. Fame brings better offers.</p>
        {career.goal && <p className="mt-1.5 text-xs font-bold text-dark"><span className="font-normal text-light">The team wants: </span>{career.goal}</p>}
      </div>
    </div>
  );
}

const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `\u2212${-n}` : "0");

// A value and its bar, out of 100. Form begins in the middle and goes both ways.
function Meter({ label, value, note, from = 0, to, bad }) {
  const end = Math.max(0, Math.min(100, to));
  return (
    <div className="min-w-0">
      <dt className="font-mono text-[10px] font-bold uppercase tracking-wide text-light">{label}</dt>
      <dd>
        <span className="flex flex-wrap items-baseline gap-x-1.5 text-sm font-bold leading-tight tabular-nums text-dark">
          {value}
          {note && <span className="text-xs font-normal text-light">{note}</span>}
        </span>
        <span className="relative mt-1.5 block h-1.5 overflow-hidden rounded-full bg-surface2 ring-1 ring-inset ring-border" aria-hidden="true">
          <span className={`absolute inset-y-0 transition-all duration-500 motion-reduce:transition-none ${bad ? "bg-bad" : "bg-accent"}`} style={{ left: `${Math.min(from, end)}%`, width: `${Math.abs(end - from)}%` }} />
          {from > 0 && <span className="absolute inset-y-0 w-px bg-light" style={{ left: `${from}%` }} />}
        </span>
      </dd>
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div>
      <dt className="font-mono text-[10px] font-bold uppercase tracking-wide text-light">{label}</dt>
      <dd className="text-sm font-bold leading-tight tabular-nums text-dark">{value}</dd>
    </div>
  );
}

const Heading = ({ title, text }) => (
  <div>
    <h3 className="font-display text-xl font-extrabold leading-tight tracking-tight text-dark sm:text-2xl">{title}</h3>
    {text && <p className="mt-2 text-sm leading-relaxed text-medium">{text}</p>}
  </div>
);

// --- contracts

const OPTION = "w-full rounded-xl border border-border bg-surface p-4 text-left transition hover:border-brand/60 hover:bg-brand/5 disabled:opacity-60";
// In a career together the one you picked stays marked while the others think.
const optionClass = (on) => (on ? `${OPTION} !border-brand !bg-brand/10 !opacity-100` : OPTION);

function Offers({ career, busy, picked, onChoose }) {
  return (
    <>
      <Heading title={career.title} text={career.text} />
      <div className="space-y-3">
        {career.offers.map((o, i) =>
          o.retire ? (
            <Retire key={i} busy={busy} onChoose={() => onChoose(i)} />
          ) : (
            <button key={i} type="button" className={optionClass(picked === i)} disabled={busy} onClick={() => onChoose(i)} style={o.color ? { borderLeft: `4px solid ${o.color}` } : undefined}>
              <Offer o={o} />
            </button>
          )
        )}
      </div>
    </>
  );
}

function Offer({ o }) {
  const f1 = o.trait != null;
  const trend = o.trend == null ? null : trendOf(o.trend);
  const Arrow = o.trend > 0 ? ArrowUp : o.trend < 0 ? ArrowDown : ArrowRight;
  const tag = o.parts ? "Renewal, with new parts on the car" : o.promised ? "As promised" : o.renewal ? "Renewal" : o.again ? "Stay" : o.reserve ? "Reserve driver" : null;
  return (
    <>
      <span className="flex items-start justify-between gap-3">
        <TeamCar color={o.color} team={o.team} kart={o.kart} className="hidden h-9 w-24 shrink-0 min-[400px]:block" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 text-base font-bold leading-tight text-dark"><RoadLogo team={o.team} size={24} />{o.team}</span>
          <span className="mt-0.5 block text-xs text-light">
            {o.series}
            {tag && <span className="font-bold text-accent"> · {tag}</span>}
          </span>
        </span>
        <Car stars={o.stars} />
      </span>
      {f1 ? (
        <span className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-medium">
          {o.reserve ? (
            <span>{o.promise ? "One year on the bench, then the race seat is yours." : "One year on the bench, and then we will see."}</span>
          ) : (
            <span>{o.role === 1 ? "Number one" : "Number two"}{o.mate && ` next to ${o.mate}`}</span>
          )}
          <span className="inline-flex items-center gap-1">
            {trend ? <><Arrow className="h-3.5 w-3.5" aria-hidden="true" />{trend}</> : "Nobody knows how fast it is"}
          </span>
          {!o.reserve && <span className={FIT[o.fit][1]}>{FIT[o.fit][0]}</span>}
        </span>
      ) : (
        <span className="mt-3 block text-xs leading-relaxed text-medium">
          {!o.again && <span className="font-bold text-dark">{KIND[o.kind]}. </span>}
          {o.note}
        </span>
      )}
      {o.goal && <span className="mt-2 block text-xs font-bold text-dark"><span className="font-normal text-light">They want: </span>{o.goal}</span>}
    </>
  );
}

// How good the car is, in five bars.
function Car({ stars }) {
  return (
    <span className="shrink-0 text-right">
      <span className="block font-mono text-[10px] font-bold uppercase tracking-wide text-light">Car</span>
      {stars == null ? (
        <span className="font-mono text-sm font-bold text-dark">?</span>
      ) : (
        <span className="mt-1 flex gap-0.5" role="img" aria-label={`${stars} out of 5`}>
          {[1, 2, 3, 4, 5].map((n) => (
            <span key={n} className={`h-2.5 w-3 rounded-[2px] ${n <= stars ? "bg-accent" : "bg-surface2 ring-1 ring-inset ring-border"}`} />
          ))}
        </span>
      )}
    </span>
  );
}

// Twice, because there is no way back.
function Retire({ busy, onChoose }) {
  const [sure, setSure] = useState(false);
  if (!sure)
    return (
      <button type="button" className={`${OPTION} flex items-center gap-3 text-sm font-bold text-dark`} disabled={busy} onClick={() => setSure(true)}>
        <FlagIcon className="h-4 w-4" aria-hidden="true" /> Retire
      </button>
    );
  return (
    <div className="rounded-xl border border-border bg-surface2/50 p-4">
      <p className="text-sm font-bold text-dark">Hang up the helmet for good?</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn-primary" disabled={busy} onClick={onChoose}>Yes, retire</button>
        <button type="button" className="btn-secondary border border-border" onClick={() => setSure(false)}>Keep racing</button>
      </div>
    </div>
  );
}

// --- a decision, and what came of it

function Story({ career, busy, picked, onChoose }) {
  const { event } = career;
  return (
    <>
      <Heading title={event.title} text={event.text} />
      {event.options ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {event.options.map((o, i) => (
            <button key={i} type="button" className={optionClass(picked === i)} disabled={busy} onClick={() => onChoose(i)}>
              <span className="block text-sm font-bold text-dark">{o.label}</span>
              <span className="mt-1 block text-xs text-light">{o.gamble ? `A gamble. It works ${o.chance} times out of 100.` : "No risk"}</span>
            </button>
          ))}
        </div>
      ) : (
        <>
          <Outcome event={event} />
          <button type="button" className="btn-primary h-11 w-full px-6 sm:w-auto" disabled={busy} onClick={() => onChoose(0)}>Start the season</button>
        </>
      )}
    </>
  );
}

export function Outcome({ event }) {
  return (
    <div className="rounded-xl border border-border bg-surface2/50 p-4">
      <p className="text-xs font-bold text-light">{event.picked}</p>
      <p className="mt-1.5 text-sm leading-relaxed text-dark">{event.outcome}</p>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs font-bold">
        {event.change.map(({ label, up, by }) => (
          <li key={label} className={`inline-flex items-center gap-1 ${up ? "text-ok" : "text-bad"}`}>
            {up ? <ArrowUp className="h-3.5 w-3.5" aria-label="up" /> : <ArrowDown className="h-3.5 w-3.5" aria-label="down" />}
            {label}
            {by != null && <span className="tabular-nums">{by ? signed(by) : "at its limit"}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

// --- the season

// First the race that was just decided, then the rounds up to now, then the rest.
// On a page that was reloaded it is all there at once.
// In 3D (`air`, roadBroadcast.jsx) the race plays above the step instead.
function useShow(career, live, rounds, air) {
  const { film } = career;
  const [flat, setFlat] = useState(!!film && live);
  const filming = air.on ? air.filming : flat;
  useEffect(() => {
    if (air.on && !air.filming) setFlat(false);
  }, [air.on, air.filming]);
  const [counting, setCounting] = useState(live && rounds.length > 0);
  return {
    filming,
    open: !filming && !counting,
    top: filming ? !air.on && (
      <RaceFilm film={film} number={career.me.number} onDone={() => setFlat(false)} />
    ) : film ? (
      <RaceResult film={film} />
    ) : null,
    from: live && (filming || counting) ? (film ? film.round - 1 : 0) : rounds.length,
    counted: () => setCounting(false),
  };
}

// A big race: where you stand, and how you want to drive it.
function RaceDay({ career, live, busy, picked, news, air, onShown }) {
  const { day } = career;
  const show = useShow(career, live, day.rounds, air);
  useEffect(() => {
    if (show.open) onShown();
  }, [show.open, onShown]);
  if (air.grid) return null;
  return (
    <>
      {show.top}
      {!show.filming && day.rounds.length > 0 && (
        <SeasonSoFar rounds={day.rounds} total={day.total} field={career.field} from={show.from} onDone={show.counted} />
      )}
      {show.open && (
        <div className={`space-y-4 ${live ? "content-in" : ""}`}>
          {news && <Outcome event={news} />}
          <div className="grid items-center gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
            <div>
              <p className="flex items-center gap-2 text-xs font-semibold text-light">
                {day.country && <Flag code={day.country} w={18} h={13} />}
                {day.last ? "The last race of the season" : `Round ${day.round} of ${day.total}`}
              </p>
              <h3 className="mt-1 font-display text-2xl font-extrabold leading-tight tracking-tight text-dark sm:text-3xl">{day.country ? day.name : `${day.seriesName}, ${day.name}`}</h3>
              <p className="mt-2 text-sm leading-relaxed text-medium">{day.stake}</p>
              <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
                <Stat label="On the grid" value={ordinal(day.grid)} />
                <Stat label="Championship" value={ordinal(day.position)} />
                <Stat label="Points" value={day.points} />
                <Stat label="Track" value={day.wet ? "Wet" : "Dry"} />
                {day.rival && <Stat label={`${career.rival.name} starts`} value={ordinal(day.rival)} />}
              </dl>
            </div>
            <div className="rounded-xl bg-[#0b1220] p-2">
              <Circuit outline={day.outline} className="h-32 w-full" label={`The circuit: ${day.name}`} />
            </div>
          </div>
          <p className="text-sm font-bold text-dark">How do you drive it?</p>
          <Options list={day.options} picked={picked} busy={busy} onChoose={air.plan} />
          {air.able && day.outline && picked == null && (
            <label className="flex w-fit cursor-pointer items-center gap-2.5 text-sm text-medium">
              <input type="checkbox" className="h-5 w-5 accent-primary" checked={air.want} onChange={air.toggle} />
              {day.lights ? "Race in 3D, with your own start on the lights" : "Race in 3D"}
            </label>
          )}
        </div>
      )}
    </>
  );
}

// Halfway through a big race: the cars stand still until you have decided.
function Call({ career, live, busy, picked, air, onChoose }) {
  const { day, film, me } = career;
  const [flat, setFlat] = useState(!live);
  const still = air.on ? !air.filming : flat;
  // Below the big picture the question would be out of sight on a phone.
  const ask = useRef(null);
  useEffect(() => {
    if (air.on && still) ask.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [air.on, still]);
  return (
    <>
      {!air.on && <RaceFilm film={film} number={me.number} still={still} onDone={() => setFlat(true)} />}
      {still && (
        <div ref={ask} className={`scroll-mb-28 scroll-mt-24 space-y-4 ${live ? "content-in" : ""}`}>
          <div>
            <p className="text-xs font-semibold text-light">Halfway, you are {ordinal(day.place)}. {film.text}</p>
            <h3 className="mt-1 font-display text-2xl font-extrabold leading-tight tracking-tight text-dark">{day.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-medium">{day.text}</p>
          </div>
          <Options list={day.options} picked={picked} busy={busy} onChoose={onChoose} />
        </div>
      )}
    </>
  );
}

const Options = ({ list, busy, picked, onChoose }) => (
  <div className="grid gap-3 sm:grid-cols-2">
    {list.map((o, i) => (
      <button key={i} type="button" className={optionClass(picked === i)} disabled={busy} onClick={() => onChoose(i)}>
        <span className="block text-sm font-bold text-dark">{o.label}</span>
        <span className="mt-1 block text-xs text-light">{o.gamble && "A gamble. "}{o.note}</span>
        <span className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-light">
          {o.chance != null && <span>Works <b className="font-mono tabular-nums text-dark">{o.chance}%</b></span>}
          <span>Out of the race <b className={`font-mono tabular-nums ${o.out >= 10 ? "text-bad" : "text-dark"}`}>{o.out}%</b></span>
          {o.skill && <span>Your {o.skill} <b className="font-mono tabular-nums text-dark">{o.level}</b></span>}
        </span>
      </button>
    ))}
  </div>
);

function Recap({ career, live, busy, next, air, onChoose, onShown }) {
  const s = career.season;
  const rounds = s.rounds || [];
  const show = useShow(career, live, rounds, air);
  useEffect(() => {
    if (show.open) onShown();
  }, [show.open, onShown]);
  const [table, setTable] = useState("drivers");
  const reserve = !s.position;
  const season = rounds.length > 0 && !show.filming && <SeasonSoFar rounds={rounds} total={rounds.length} field={s.table.length} from={show.from} onDone={show.counted} />;
  if (!show.open) return <>{show.top}{season}</>;
  return (
    <>
      {show.top}
      {s.title && <TitleParty text={s.series === "f1" ? "World champion" : `${s.seriesName} champion`} kind={s.series === "f1" ? "driver" : "junior"} color={s.color} />}
      {s.teamTitle && <TitleParty text="Constructors' champions" kind="team" color={s.color} />}
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-xs font-semibold text-light"><RoadLogo team={s.team} size={20} />{s.seriesName} {s.year}, {s.team}</p>
          <p className="mt-1 text-base font-bold leading-snug text-dark sm:text-lg">{s.headline}</p>
        </div>
        {!reserve && (
          <div className="shrink-0 text-right">
            <div className={`font-display text-4xl font-extrabold leading-none tabular-nums ${s.title ? "text-[color:var(--medal-1)]" : "text-dark"}`}>{ordinal(s.position)}</div>
            <div className="mt-1 text-xs text-light">in the standings</div>
          </div>
        )}
      </div>
      {!reserve && (
        <>
          <dl className="grid grid-cols-3 gap-3 sm:grid-cols-5">
            <Stat label="Points" value={s.points} />
            <Stat label="Wins" value={s.wins} />
            <Stat label="Podiums" value={s.podiums} />
            <Stat label="Poles" value={s.poles} />
            <Stat label="Not finished" value={s.out} />
          </dl>
          {season}
        </>
      )}
      {s.goal && <GoalResult goal={s.goal} />}
      <p className="text-sm text-medium">
        {s.title ? "Nobody scored more than you." : s.mate?.name === s.champion ? `Your teammate ${s.champion} is champion with ${s.mate.points} points.` : `${s.champion} is champion.`}
        {s.mate && s.mate.name !== s.champion && ` Your teammate ${s.mate.name} came ${ordinal(s.mate.position)} with ${s.mate.points} points.`}
        {s.teamTitle && ` ${s.team} scored the most points with both cars: that is the constructors' title.`}
        {s.rival && ` Your rival ${s.rival.name} came ${ordinal(s.rival.position)}. Seasons ahead: you ${s.rival.me}, ${s.rival.name} ${s.rival.them}.`}
      </p>
      <button type="button" className="btn-primary h-11 w-full px-6 sm:w-auto" disabled={busy} onClick={() => onChoose(0)}>{next || `On to ${s.year + 1}`}</button>
      {s.table && (
        <details className="group rounded-xl border border-border">
          <summary className="cursor-pointer px-4 py-3 text-sm font-bold text-dark">Final standings</summary>
          {s.teams && (
            <div className="flex gap-4 border-t border-border px-4 pt-3 text-xs font-bold">
              {["drivers", "teams"].map((k) => (
                <button key={k} type="button" aria-pressed={table === k} className={table === k ? "text-dark underline decoration-2 underline-offset-4" : "text-light hover:text-dark"} onClick={() => setTable(k)}>
                  {k === "drivers" ? "Drivers" : "Teams"}
                </button>
              ))}
            </div>
          )}
          <ol className="divide-y divide-border px-4 py-2">
            {(table === "teams" && s.teams ? s.teams : s.table).map((r, i) => (
              <li key={i} className={`flex items-center gap-3 py-1.5 text-sm ${r.me || (table === "teams" && r.team === s.team) ? "font-bold text-accent" : r.player ? "font-bold text-dark" : "text-dark"}`}>
                <span className="w-5 shrink-0 text-right font-mono text-xs tabular-nums text-light">{i + 1}</span>
                {r.color ? <TeamDot color={r.color} /> : null}
                {!r.name && <RoadLogo team={r.team} size={20} />}
                <span className="min-w-0 flex-1 truncate">
                  {r.name || r.team}
                  {r.name && <span className="text-xs font-normal text-light"> · {r.team}</span>}
                </span>
                <span className="font-mono tabular-nums">{r.points}</span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </>
  );
}

// --- the end, and the lists

function TheEnd({ career, onAgain }) {
  const { end, me, history } = career;
  const t = end.totals;
  const cells = [["World titles", t.titles], ["Wins", t.wins], ["Podiums", t.podiums], ["Poles", t.poles], ["Races", t.races], ["Constructors' titles", t.teamTitles], ["Junior titles", t.juniorTitles], ["Best skill", t.best]];
  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-light">{history[0]?.year ?? career.year} to {history.at(-1)?.year ?? career.year}, retired at {me.age}</p>
          <h3 className="mt-1 font-display text-2xl font-extrabold leading-tight tracking-tight text-dark sm:text-3xl">{end.rank}</h3>
          <p className="mt-2 text-sm leading-relaxed text-medium">{end.text}</p>
        </div>
        <div className="shrink-0 text-right">
          <div className="font-display text-4xl font-extrabold leading-none tabular-nums text-dark">{end.score}</div>
          <div className="mt-1 text-xs text-light">career score</div>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-4">
        {cells.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-light">{label}</dt>
            <dd className="font-display text-2xl font-extrabold leading-tight tabular-nums text-dark">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary h-11 w-full px-6 sm:w-auto" onClick={onAgain}>New career</button>
        <CopyButton label="Copy result" onCopy={() => navigator.clipboard.writeText(roadText({ career, url: `${gamesUrl()}?play=road` }))} />
      </div>
      <Years history={history} />
    </>
  );
}

function History({ career }) {
  return (
    <section className="card">
      <CardBar title="Your career so far" />
      <div className="px-4 py-2 sm:px-6"><Years history={career.history} /></div>
    </section>
  );
}

// The latest year on top.
function Years({ history }) {
  return (
    <ol className="divide-y divide-border">
      {[...history].reverse().map((h) => (
        <li key={h.year} className="flex items-center gap-3 py-2 text-sm">
          <span className="w-9 shrink-0 font-mono text-xs tabular-nums text-light">{h.year}</span>
          <RoadLogo team={h.team} size={20} />
          <span className="min-w-0 flex-1 truncate font-bold text-dark">
            {h.team}
            <span className="text-xs font-normal text-light"> · {h.seriesName}</span>
          </span>
          {h.wins > 0 && <span className="shrink-0 text-xs text-light">{h.wins} {h.wins === 1 ? "win" : "wins"}</span>}
          <span className="flex w-14 shrink-0 items-center justify-end gap-1 font-mono text-sm font-bold tabular-nums text-dark">
            {h.title && <Trophy className="h-3.5 w-3.5 text-[color:var(--medal-1)]" aria-label="Champion" />}
            {h.position ? ordinal(h.position) : "–"}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function Records({ career }) {
  return (
    <section className="card">
      <CardBar title="Most world titles" />
      <ol className="divide-y divide-border">
        {career.records.map((r) => (
          <li key={r.name} className={`flex items-center gap-3 px-5 py-2 text-sm sm:px-6 ${r.me ? "bg-brand/10" : ""}`}>
            <Flag code={r.country} w={18} h={13} />
            <span className="min-w-0 flex-1 truncate font-bold text-dark">{r.name}</span>
            <span className="font-mono font-bold tabular-nums text-dark">{r.titles}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function BestCareers({ data }) {
  const { shown, more } = useFold(data?.top, 10);
  return (
    <section className="card">
      <CardBar title="Best careers" />
      {data?.top.length ? (
        <ol className="divide-y divide-border">
          {shown.map((r, i) => (
            <li key={i} className={`flex items-center gap-3 px-5 py-2.5 sm:px-6 ${r.me ? "bg-brand/10" : ""}`}>
              <span className="w-5 shrink-0 text-right font-mono text-sm font-bold tabular-nums text-light">{i + 1}</span>
              <DriverAvatar name={r.name} photoUrl={r.photoUrl} color="#4251a8" size={28} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold text-dark">{r.name}</span>
                <span className="block truncate text-xs text-light">{r.titles} {r.titles === 1 ? "title" : "titles"}, {r.wins} {r.wins === 1 ? "win" : "wins"}</span>
              </span>
              <span className="font-mono text-base font-bold tabular-nums text-dark">{r.score}</span>
            </li>
          ))}
        </ol>
      ) : (
        data && <p className="px-5 py-5 text-sm text-light sm:px-6">Nobody has retired yet. The first spot is free.</p>
      )}
      {more}
      <div className="space-y-2 border-t border-border px-5 py-4 text-xs leading-relaxed text-light sm:px-6">
        <p>A world title is 100, a constructors' title 20, a win 10, a podium or a pole 3, and every 20 race points are 1 more. Only your best career is on the list, and it gives no points on the daily leaderboard.</p>
        <p>A fan game with made-up results. It has nothing to do with Formula 1, its teams or its drivers.</p>
      </div>
    </section>
  );
}
