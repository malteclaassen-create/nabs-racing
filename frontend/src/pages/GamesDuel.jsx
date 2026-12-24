import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { api } from "../api/client.js";
import { useApi } from "../hooks/useApi.js";
import { CardBar, DriverAvatar, ErrorBox, Notice, Skeleton } from "../components/ui.jsx";
import BillionGame from "./GamesBillion.jsx";
import { CopyButton } from "./GamesSkill.jsx";
import GamesTabs, { PACKS } from "./GamesTabs.jsx";
import { SignIn } from "./GamesGuess.jsx";
import { longText } from "./chessPage.mjs";
import { withDeadline } from "./gamesPage.mjs";
import { PACK_NAME, duelDetail, duelLink, resultText, sidesOf } from "./duelPage.mjs";

// ---------------------------------------------------------------------------
// The quiz duel of One in a Nabsillion: the same five questions for two members,
// each whenever they have time.
//   ?play=billion&view=duel              offers, duels and the table
//   ?play=billion&view=duel&duel=<id>    one duel
// The state is always the server's (backend services/duelService.js), which says
// nothing about the other side's play until both are done. A duel is only read
// when it is opened and after your own moves: the bell tells the rest.
// ---------------------------------------------------------------------------

const REFRESH_MS = 30_000;
const TAP = "h-11 px-4";
const OTHER = `btn-secondary border border-border ${TAP}`;

export default function DuelGame({ id, data, canPlay }) {
  return id ? <Duel key={id} id={id} page={data} canPlay={canPlay} /> : <Lobby canPlay={canPlay} />;
}

function Page({ children, aside }) {
  return (
    <>
      <section className="card min-w-0">
        <CardBar title="Quiz duel" />
        <div className="space-y-5 p-4 sm:p-6">
          <GamesTabs game="billion" value="duel" />
          {children}
        </div>
      </section>
      <section className="card min-w-0">
        {aside}
        <CardBar title="How it works" />
        <div className="space-y-2 px-5 py-4 text-xs leading-relaxed text-light sm:px-6">
          <p>Both get the same five questions, 25 seconds each and three wrong names at most. The rarer the answers, the more points, and the higher total wins.</p>
          <p>Once a duel is accepted there are three days to play. What you leave out counts nothing. You see the other side&apos;s answers when both are done.</p>
          <p>Duels give no points on the leaderboard, and today&apos;s questions never come up here.</p>
          <p>
            Formula 1 results from{" "}
            <a href="https://github.com/f1db/f1db" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-dark">F1DB</a>
            {" "}(<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-dark">CC BY 4.0</a>), shortened for this game.
          </p>
        </div>
      </section>
    </>
  );
}

// --- offers and duels --------------------------------------------------------------

function Lobby({ canPlay }) {
  const lobby = useApi(useCallback(() => api.duelLobby(), []));
  const { reload } = lobby;
  useEffect(() => {
    const t = setInterval(() => !document.hidden && reload(), REFRESH_MS);
    return () => clearInterval(t);
  }, [reload]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const navigate = useNavigate();
  const act = async (fn, open) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      if (open) navigate(duelLink(open));
      else reload();
    } catch (e) {
      setError(e.message);
      reload();
    } finally {
      setBusy(false);
    }
  };
  const d = lobby.data;
  if (!d) return <Page>{lobby.error ? <ErrorBox message={lobby.error} onRetry={reload} /> : <Skeleton className="h-64 w-full rounded-xl" />}</Page>;

  const rivalOf = (g) => (g.mySide === "by" ? g.to : g.by);
  const accept = (g) => (
    <button type="button" className={`btn-primary ${TAP}`} disabled={busy} onClick={() => act(() => api.duelDo(g.id, "accept"), g.id)}>Accept</button>
  );
  const open = (g) => <Link to={duelLink(g.id)} className={g.myTurn ? `btn-primary ${TAP}` : OTHER}>{g.myTurn ? "Play" : "Open"}</Link>;
  const row = (buttons) => (g) => (
    <Row key={g.id} person={rivalOf(g) || { name: "Anyone" }} detail={duelDetail(g)} strong={g.myTurn}>{buttons(g)}</Row>
  );
  return (
    <Page aside={<Table rows={d.table} />}>
      <p className="text-sm text-medium">Five questions, the same for both of you, played whenever you have time. The rarer answers win.</p>
      {!canPlay && <SignIn />}
      {error && <Notice kind="error">{error}</Notice>}
      <List
        title="You have been challenged"
        rows={d.toMe}
        render={row((g) => (
          <>
            {accept(g)}
            <button type="button" className={OTHER} disabled={busy} onClick={() => act(() => api.duelDo(g.id, "decline"))}>Decline</button>
          </>
        ))}
      />
      <List title="Your duels" rows={d.playing} render={row(open)} />
      <List title="Open to anyone" rows={d.anyone} render={row((g) => canPlay && accept(g))} />
      {canPlay && <Offer onSent={(id) => navigate(duelLink(id))} />}
      <List title="Waiting for an answer" rows={d.waiting} render={row(open)} />
      <List
        title={canPlay ? "Your last duels" : "Last duels"}
        rows={d.recent}
        render={(g) => {
          const [left, right] = sidesOf(g);
          const { title, score } = resultText(g);
          return (
            <li key={g.id}>
              <Link to={duelLink(g.id)} className="flex min-h-[44px] items-center justify-between gap-3 py-2 text-sm hover:underline">
                <span className="min-w-0 truncate font-bold text-dark">{nameOf(g[left])} v {nameOf(g[right])}</span>
                <span className="shrink-0 text-right text-xs text-light">
                  <span className="block max-w-[9rem] truncate">{title}</span>
                  <span className="block font-mono tabular-nums">{score}</span>
                </span>
              </Link>
            </li>
          );
        }}
      />
    </Page>
  );
}

const nameOf = (p) => (p?.me ? "You" : p?.name || "Member");

function List({ title, rows, render }) {
  if (!rows.length) return null;
  return (
    <div>
      <h3 className="text-sm font-bold text-dark">{title}</h3>
      <ul className="mt-1 divide-y divide-border">{rows.map(render)}</ul>
    </div>
  );
}

function Row({ person, detail, strong, children }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
      <DriverAvatar name={person.name} photoUrl={person.photoUrl} color="#4251a8" size={32} />
      <span className="min-w-[8rem] flex-1">
        <span className="block truncate text-sm font-bold text-dark">{person.name}</span>
        <span className={`block text-xs ${strong ? "font-bold text-accent" : "text-light"}`}>{detail}</span>
      </span>
      <span className="ml-auto flex shrink-0 gap-2">{children}</span>
    </li>
  );
}

function Table({ rows }) {
  if (!rows.length) return null;
  return (
    <>
      <CardBar title="Most wins" />
      <div className="px-5 py-3 sm:px-6">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-right text-xs text-light">
              <th className="py-1 text-left font-normal">Player</th>
              <th className="w-12 font-normal">Won</th>
              <th className="w-14 font-normal">Drawn</th>
              <th className="w-12 font-normal">Lost</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r, i) => (
              <tr key={i} className="text-right font-mono tabular-nums text-medium">
                <td className={`max-w-0 truncate py-2 text-left font-sans ${r.me ? "font-bold text-dark" : ""}`}>{r.name}</td>
                <td className="font-bold text-dark">{r.won}</td>
                <td>{r.drawn}</td>
                <td>{r.lost}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const RIVALS = [{ key: "anyone", label: "Anyone" }, { key: "member", label: "A member" }];

function Offer({ onSent }) {
  const [rival, setRival] = useState("anyone");
  const [to, setTo] = useState("");
  const [pack, setPack] = useState("nabs");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const named = rival === "member";
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSent((await api.duelOffer(named ? to : null, pack)).id);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl bg-surface2 p-4 sm:p-5">
      <h3 className="font-display text-lg font-extrabold tracking-tight text-dark">New duel</h3>
      <Choice legend="Against" name="duel-rival" items={RIVALS} value={rival} onChange={setRival} />
      {named && <Members value={to} onChange={setTo} />}
      <Choice legend="Questions about" name="duel-pack" items={PACKS} value={pack} onChange={setPack} />
      {error && <Notice kind="error">{error}</Notice>}
      <button type="submit" disabled={busy || (named && !to)} className={`btn-primary w-full sm:w-auto ${TAP}`}>
        {named ? "Send challenge" : "Offer a duel"}
      </button>
      <p className="text-xs text-light">{named ? "They get a note in the bell and have three days." : "Everybody sees it here for a week. The first to accept plays."}</p>
    </form>
  );
}

function Choice({ legend, name, items, value, onChange }) {
  return (
    <fieldset className="text-sm">
      <legend className="mb-1 text-light">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {items.map((c) => (
          <label key={c.key} className={`flex min-h-[44px] cursor-pointer items-center rounded-lg border px-4 text-sm font-bold transition focus-within:ring-2 focus-within:ring-brand ${value === c.key ? "border-brand bg-brand/15 text-dark" : "border-border text-medium hover:border-brand/50"}`}>
            <input type="radio" name={name} value={c.key} checked={value === c.key} onChange={() => onChange(c.key)} className="sr-only" />
            {c.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// Only asked for when somebody wants to pick a member. The same list as for chess.
function Members({ value, onChange }) {
  const people = useApi(useCallback(() => api.chessOpponents(), []));
  if (people.error && !people.data) return <Notice kind="error">{people.error}</Notice>;
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-light">Who</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="input h-11 w-full" disabled={!people.data}>
        <option value="">{people.data ? "Pick a member" : "Loading"}</option>
        {(people.data || []).map((p) => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
      </select>
    </label>
  );
}

// --- one duel ---------------------------------------------------------------------------

function Duel({ id, page, canPlay }) {
  const loaded = useApi(useCallback(async () => withState(await api.duel(id)), [id]));
  const [moved, setMoved] = useState(null); // as the last move left it
  const [landed, setLanded] = useState(true); // the result waits for the car
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const navigate = useNavigate();
  const duel = moved || loaded.data;

  // The names of a pack come with the first answer, those of the league are on the page.
  const options = loaded.data?.options;
  const pack = loaded.data?.pack;
  const data = useMemo(() => (pack === "mixed" ? { ...page, f1: options } : { ...page, ...options }), [page, options, pack]);

  const take = (raw) => {
    const next = withState(raw);
    if ((next.state?.rounds.length || 0) > (duel.state?.rounds.length || 0)) setLanded(false);
    setMoved(next);
  };
  const press = (fn) => async () => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const back = (
    <Link to={duelLink()} className={`${OTHER} gap-2`}>
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      All duels
    </Link>
  );
  if (!duel) {
    return (
      <Page>
        {loaded.error ? <Notice kind="error">{loaded.error}</Notice> : <Skeleton className="h-96 w-full rounded-xl" />}
        {loaded.error && back}
      </Page>
    );
  }

  const { state, status } = duel;
  const mine = duel.mySide === "by";
  const rival = mine ? duel.to : duel.by;
  const over = status === "done" && landed;
  const close = press(async () => {
    await api.duelDo(id, "decline");
    navigate(duelLink());
  });
  return (
    <Page>
      {over ? (
        <Result duel={duel} />
      ) : (
        <>
          <div>
            <h3 className="break-words font-display text-xl font-extrabold leading-tight tracking-tight text-dark">
              {duel.mySide ? `You v ${rival ? rival.name : "anyone"}` : `${duel.by.name} is looking for a quiz duel`}
            </h3>
            <p className="mt-1 text-sm text-light">
              Questions about {PACK_NAME[duel.pack]}{duel.leftMs != null && `, ${longText(duel.leftMs)} left${status === "open" ? " to accept" : ""}`}
            </p>
          </div>
          {state ? (
            <BillionGame
              state={state}
              day="duel"
              data={data}
              canPlay={canPlay}
              onState={() => {}}
              onScored={() => setLanded(true)}
              calls={{
                next: async () => take(await api.duelDo(id, "next")),
                answer: async (answer) => take(await api.duelDo(id, "answer", { n: state.current?.n, id: answer })),
              }}
              texts={{
                intro: `Five questions with many right answers each, and ${rival ? `${rival.name} gets` : "whoever accepts gets"} the same ones. The rarer your answer, the more it is worth. You have ${state.seconds} seconds per question, and they start when you press the button.`,
                total: (
                  <div role="status">
                    <div className="font-display text-3xl font-extrabold tabular-nums tracking-tight">{state.score} of 500</div>
                    <p className="mt-1 text-sm text-white/75">{waitingText(duel, rival)}</p>
                  </div>
                ),
                note: "An obvious answer is worth 15, then 35, 60, 85 and 100 for one in a nabsillion. Three wrong names end a question.",
              }}
            />
          ) : (
            duel.forMe && (
              <div className="space-y-4 rounded-xl bg-surface2 p-4 sm:p-5">
                <p className="text-sm text-medium">Five questions, 25 seconds each, and the rarer answers win. Accepting does not start the clock yet, you do that question by question.</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={`btn-primary ${TAP}`} disabled={busy} onClick={press(async () => take(await api.duelDo(id, "accept")))}>Accept the duel</button>
                  {duel.to?.me && <button type="button" className={OTHER} disabled={busy} onClick={close}>Decline</button>}
                </div>
              </div>
            )
          )}
        </>
      )}
      {error && <Notice kind="error">{error}</Notice>}
      {!canPlay && !over && <SignIn />}
      {!state?.current && (
        <div className="flex flex-wrap gap-2">
          {back}
          {status === "open" && mine && (
            <>
              {!duel.to && <CopyButton label="Copy link" onCopy={() => navigator.clipboard.writeText(`${window.location.origin}${duelLink(id)}`)} />}
              <button type="button" className={OTHER} disabled={busy} onClick={close}>Take back</button>
            </>
          )}
        </div>
      )}
    </Page>
  );
}

const withState = (duel) => ({ ...duel, state: withDeadline(duel.state) });

function waitingText(duel, rival) {
  if (duel.status === "open") return rival ? `${rival.name} has not accepted yet. The bell tells you how it ends.` : "Nobody has accepted yet. The bell tells you how it ends.";
  return `${rival?.name || "Member"} is not done yet. The bell tells you how it ends.`;
}

// Both sides next to each other, question by question.
function Result({ duel }) {
  const sides = sidesOf(duel);
  const { title } = resultText(duel);
  return (
    <div className="content-in space-y-4">
      <div role="status">
        <h3 className="break-words font-display text-2xl font-extrabold leading-tight tracking-tight text-dark">{title}</h3>
        <p className="mt-1 text-sm text-light">Questions about {PACK_NAME[duel.pack]}</p>
      </div>
      <div className="grid grid-cols-2 gap-3 border-b border-border pb-4">
        {sides.map((side) => (
          <div key={side} className="min-w-0">
            <div className="flex items-center gap-2">
              <DriverAvatar name={duel[side]?.name || "Member"} photoUrl={duel[side]?.photoUrl} color="#4251a8" size={28} />
              <span className="min-w-0 truncate text-sm font-bold text-dark">{nameOf(duel[side])}</span>
            </div>
            <div className={`mt-1 font-mono text-3xl font-bold tabular-nums ${duel.result === side ? "text-ok" : "text-dark"}`}>{duel.scores[side]}</div>
          </div>
        ))}
      </div>
      <ol className="divide-y divide-border">
        {duel.questions.map((q, i) => (
          <li key={i} className="py-3 text-sm first:pt-0">
            <p className="break-words text-medium">{i + 1}. {q.text}{duel.pack === "mixed" && q.league === "NABS" && " (NABS)"}</p>
            <div className="mt-1.5 grid grid-cols-2 gap-3">
              {sides.map((side) => {
                const said = q[side];
                const best = said.points > q[side === "by" ? "to" : "by"].points;
                return (
                  <div key={side} className="min-w-0">
                    <span className={`block break-words ${said.answer ? "font-bold text-dark" : "text-light"}`}>{said.answer || "No answer"}</span>
                    <span className="block text-xs text-light">
                      <span className={`font-mono font-bold tabular-nums ${best ? "text-ok" : "text-medium"}`}>{said.points}</span>
                      {said.tier && ` · ${said.tier}`}
                    </span>
                  </div>
                );
              })}
            </div>
            {q.rarest && <p className="mt-1.5 break-words text-xs text-light">Rarest of {q.answers}: {q.rarest}</p>}
          </li>
        ))}
      </ol>
    </div>
  );
}
