import { useEffect, useState } from "react";
import { api } from "../api.js";
import { dateTime } from "../format.js";
import { useScope } from "./scope.jsx";
import { useAdminList, useAction, Message, Section, Field } from "./common.jsx";

// The race server's entry_list.ini for a round, made from the season's entry
// list and the round's sign-ups. The car, skins and places are set once per
// season; a round can have a car of its own (Sahara Saturdays).
const HOURS = 3600 * 1000;

export default function ServerListAdmin() {
  const { currentSeason } = useScope();
  if (!currentSeason) return <Section title="Server entry list">Pick a season first.</Section>;
  return <SeasonList key={currentSeason.id} season={currentSeason} />;
}

function SeasonList({ season }) {
  const { reloadSeasons } = useScope();
  const { data: races, error: racesError, reload: reloadRaces } = useAdminList(`/admin/races?season=${season.id}`);
  const { data: entryData, reload: reloadEntries } = useAdminList(`/admin/seasons/${season.id}/entries`);
  const [picked, setPicked] = useState(null);
  const [mode, setMode] = useState("yes");
  // the next round, else the last one
  const next = races?.find((r) => new Date(r.startsAt).getTime() > Date.now() - 3 * HOURS) || races?.[races.length - 1];
  const race = races?.find((r) => r.id === picked) || next;
  const { data: signups, reload: reloadSignups } = useAdminList(race ? `/admin/races/${race.id}/signups` : null);
  const { data: list, error, reload } = useAdminList(race ? `/admin/races/${race.id}/entry-list?mode=${mode}` : null);

  return (
    <div className="space-y-6">
      <ServerSettings
        title={`Server · ${season.name}`}
        hint="The names of the folders on the server: the car as in content/cars, the skins as in that car's skins folder. Drivers without a skin of their own get these in turn."
        row={season}
        slots
        save={(f) => api.put(`/admin/seasons/${season.id}`, f)}
        onSaved={() => Promise.all([reloadSeasons(), reload()])}
      />
      <Section title="Entry list for a round">
        {racesError && <Message message={{ ok: false, text: racesError.message }} />}
        {races && !race && <p className="text-sm text-muted">This season has no rounds yet.</p>}
        {race && (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Round">
                <select className="input w-full sm:w-72" value={race.id} onChange={(e) => setPicked(Number(e.target.value))}>
                  {races.map((r) => (
                    <option key={r.id} value={r.id}>
                      R{r.round} {r.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Who goes on it">
                <select className="input w-full sm:w-72" value={mode} onChange={(e) => setMode(e.target.value)}>
                  <option value="yes">Only who signed up with yes</option>
                  <option value="open">Everyone except who said no</option>
                </select>
              </Field>
            </div>
            <p className="mt-2 text-sm text-muted">
              Starts {dateTime(race.startsAt)}.
              {signups && (signups.closed ? ` Sign-ups closed ${dateTime(signups.closesAt)}.` : "")}
            </p>
            {signups && !signups.closed && (
              <p className="mt-1 text-sm text-amber-300">Sign-ups are open until {dateTime(signups.closesAt)}. Download the file after that, the list can still change.</p>
            )}
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-semibold text-muted hover:text-ink">Another car for this round{race.acCar ? `: ${race.acCar}` : ""}</summary>
              <div className="mt-3">
                <ServerSettings key={race.id} row={race} save={(f) => api.put(`/admin/races/${race.id}`, f)} onSaved={() => Promise.all([reloadRaces(), reload()])} />
              </div>
            </details>
            <div className="mt-5">
              {error ? <Message message={{ ok: false, text: error.message }} /> : list && <RoundList list={list} race={race} />}
            </div>
          </>
        )}
      </Section>
      {race && signups && <Answers key={race.id} race={race} signups={signups} onSaved={() => Promise.all([reloadSignups(), reload()])} />}
      <DriverSkins entries={entryData?.entries || []} onSaved={() => Promise.all([reloadEntries(), reload()])} />
    </div>
  );
}

// Car, skins and places, of the season or (without the places) of a round.
function ServerSettings({ title, hint, row, slots = false, save, onSaved }) {
  const { busy, message, run } = useAction();
  const [f, setF] = useState({});
  useEffect(() => {
    setF({ acCar: row.acCar ?? "", acSkins: row.acSkins ?? "", ...(slots ? { acSlots: row.acSlots ?? "" } : {}) });
  }, [row.acCar, row.acSkins, row.acSlots, slots]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const form = (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run(() => save(f), "Saved.")) await onSaved();
      }}
    >
      <Field label="Car folder">
        <input className="input font-mono" value={f.acCar ?? ""} onChange={set("acCar")} placeholder={slots ? "e.g. ks_mazda_miata" : "empty = the season's car"} />
      </Field>
      {slots && (
        <Field label="Places on the server">
          <input className="input" type="number" min="1" value={f.acSlots ?? ""} onChange={set("acSlots")} placeholder="empty = no limit" />
        </Field>
      )}
      <Field label="Skin folders, separated by commas" className="sm:col-span-2">
        <textarea className="input font-mono" rows={2} value={f.acSkins ?? ""} onChange={set("acSkins")} />
      </Field>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button className="btn-accent" disabled={busy}>
          Save
        </button>
        <Message message={message} />
      </div>
    </form>
  );
  if (!title) return form;
  return (
    <Section title={title}>
      <p className="mb-4 text-sm text-muted">{hint}</p>
      {form}
    </Section>
  );
}

const nameList = (people) => people.map((p) => p.name).join(", ");

function RoundList({ list, race }) {
  const [copied, setCopied] = useState(null);
  useEffect(() => setCopied(null), [list]);
  const notes = [
    !list.car && "No car folder set, so there is no file yet. Enter it above.",
    list.missingSteamId.length && `Left out, no valid Steam id (add it under Drivers): ${nameList(list.missingSteamId)}`,
    list.unlinked.length && `Left out, Discord account without a driver (link it under Members): ${nameList(list.unlinked)}`,
    list.waiting.length && `No place left (${list.slots} on the server): ${nameList(list.waiting)}`,
    list.car && list.withoutSkin.length && `No skin set: ${nameList(list.withoutSkin)}`,
  ].filter(Boolean);

  function download() {
    const url = URL.createObjectURL(new Blob([list.ini], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "entry_list.ini";
    a.click();
    URL.revokeObjectURL(url);
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(list.ini);
      setCopied({ ok: true, text: "Copied." });
    } catch {
      setCopied({ ok: false, text: "Copying did not work. Use the download." });
    }
  }

  return (
    <div className="space-y-4">
      {notes.length > 0 && (
        <ul className="space-y-1 text-sm text-amber-300">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      {list.cars.length === 0 ? (
        <p className="text-sm text-muted">Nobody to put on the list for R{race.round} yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted">
              <tr>
                {["No.", "Driver", "Team", "Skin", "Ballast"].map((h) => (
                  <th key={h} className="whitespace-nowrap py-2 pr-4 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.cars.map((c) => (
                <tr key={c.driverId}>
                  <td className="py-2 pr-4 tabular-nums">{c.number ?? ""}</td>
                  <td className="whitespace-nowrap py-2 pr-4 font-semibold">
                    {c.name}
                    {c.guest && <span className="ml-2 text-xs font-normal text-muted">not on the season's list</span>}
                  </td>
                  <td className="whitespace-nowrap py-2 pr-4">{c.team ?? ""}</td>
                  <td className="py-2 pr-4 font-mono text-xs">{c.skin}</td>
                  <td className="whitespace-nowrap py-2 pr-4 tabular-nums">{[c.ballast > 0 && `${c.ballast} kg`, c.restrictor > 0 && `${c.restrictor} %`].filter(Boolean).join(" · ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-accent" disabled={!list.ini} onClick={download}>
          Download entry_list.ini
        </button>
        <button className="btn-ghost" disabled={!list.ini} onClick={copy}>
          Copy
        </button>
        <span className="text-sm text-muted">
          {list.cars.length} {list.cars.length === 1 ? "car" : "cars"}
        </span>
        <Message message={copied} />
      </div>
      {list.ini && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold text-muted hover:text-ink">Show the file</summary>
          <pre className="mt-3 max-h-96 overflow-auto rounded-xl bg-bg p-4 text-xs">{list.ini}</pre>
        </details>
      )}
    </div>
  );
}

// The members' answers, for the admin to change (also after the closing time).
function Answers({ race, signups, onSaved }) {
  const { busy, message, run } = useAction();
  const { members, withoutAccount } = signups;
  return (
    <Section title={`Answers for R${race.round} ${race.name}`} actions={<Message message={message} />}>
      <p className="mb-4 text-sm text-muted">You can change these after the sign-ups have closed. Download the file again afterwards.</p>
      {members.length === 0 && <p className="text-sm text-muted">No answers yet.</p>}
      <ul className="grid gap-3 sm:grid-cols-2">
        {members.map((m) => (
          <li key={m.userId}>
            <Field label={m.name}>
              <select
                className="input"
                value={m.status ?? ""}
                disabled={busy}
                onChange={async (e) => {
                  if (await run(() => api.put(`/admin/races/${race.id}/signups/${m.userId}`, { status: e.target.value || null }), `${m.name} saved.`)) await onSaved();
                }}
              >
                <option value="">No answer</option>
                <option value="in">I'm in</option>
                <option value="maybe">Maybe</option>
                <option value="out">Can't make it</option>
              </select>
            </Field>
          </li>
        ))}
      </ul>
      {withoutAccount.length > 0 && <p className="mt-4 text-sm text-muted">No Discord account linked, so no answer: {withoutAccount.join(", ")}</p>}
    </Section>
  );
}

function DriverSkins({ entries, onSaved }) {
  const { message, run } = useAction();
  if (!entries.length) return null;
  return (
    <Section title="Drivers' own skins" actions={<Message message={message} />}>
      <p className="mb-4 text-sm text-muted">The skin folder of a driver who has their own livery. Empty = one of the season's skins.</p>
      <ul className="grid gap-3 sm:grid-cols-2">
        {entries.map((e) => (
          <li key={e.id}>
            <Field label={e.driver.name}>
              <input
                className="input font-mono"
                defaultValue={e.acSkin ?? ""}
                onBlur={async (ev) => {
                  if ((e.acSkin ?? "") === ev.target.value.trim()) return;
                  if (await run(() => api.put(`/admin/entries/${e.id}`, { acSkin: ev.target.value }), "Saved.")) await onSaved();
                }}
              />
            </Field>
          </li>
        ))}
      </ul>
    </Section>
  );
}
