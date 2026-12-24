import { useState } from "react";
import { api } from "../api.js";
import { dateTime, flag } from "../format.js";
import { useAdminList, useAction, Message, Section, Field } from "./common.jsx";

// Drivers who registered themselves, to confirm or send back.
export default function Registrations({ onDone }) {
  const { data, error, reload } = useAdminList("/admin/registrations");
  const { busy, message, run } = useAction();
  if (error) return <Message message={{ ok: false, text: error.message }} />;
  if (!data || (!data.length && !message)) return null;
  const act = async (fn, okText) => {
    const ok = await run(fn, okText);
    // also after an error: what is shown may be out of date
    await reload();
    if (ok) {
      onDone();
      window.dispatchEvent(new Event("rr:todo"));
    }
  };
  return (
    <Section title={`Registrations (${data.length})`}>
      <p className="mb-3 text-sm text-muted">Confirming creates the driver, links the Discord account and puts them on the season's entry list.</p>
      <Message message={message} />
      <ul className="divide-y divide-line">
        {data.map((r) => (
          <Row key={`${r.id}-${r.updatedAt}`} r={r} busy={busy} act={act} />
        ))}
      </ul>
    </Section>
  );
}

const WHY = { account: "already linked to this account", steam: "has this Steam id", name: "has the same name" };

function Row({ r, busy, act }) {
  const certain = r.matches.find((m) => m.by !== "name");
  const [driverId, setDriverId] = useState(certain?.id ?? "");
  const [number, setNumber] = useState(r.number ?? "");
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState("");
  return (
    <li className="space-y-3 py-4 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {r.user.avatar ? <img src={r.user.avatar} alt="" className="h-8 w-8 rounded-full" /> : <span className="h-8 w-8 rounded-full bg-line" />}
        <span className="font-bold">
          {r.name} {flag(r.country)}
        </span>
        <span className="text-muted">Discord: {r.user.name}</span>
        <span className="text-muted">{r.season ? `${r.season.series} · ${r.season.name}` : "No series picked"}</span>
        <span className="text-muted">{dateTime(r.updatedAt)}</span>
      </div>
      <a href={`https://steamcommunity.com/profiles/${r.steamId}`} target="_blank" rel="noopener noreferrer" className="inline-block font-mono text-xs text-muted underline hover:text-ink">
        {r.steamId}
      </a>
      {certain && (
        <p className="text-amber-300">
          {certain.name} {WHY[certain.by]}. {certain.by === "steam" && "Make sure this is the same person: anyone can type in a Steam id."}
        </p>
      )}
      {r.numberTakenBy && <p className="text-amber-300">Number {r.number} is taken by {r.numberTakenBy} in this season.</p>}
      <div className="flex flex-wrap items-end gap-3">
        <Field label="No.">
          <input className="input w-20" inputMode="numeric" maxLength={3} value={number} onChange={(e) => setNumber(e.target.value)} />
        </Field>
        {!certain && r.matches.length > 0 && (
          <Field label="Driver">
            <select className="input w-full sm:w-72" value={driverId} onChange={(e) => setDriverId(e.target.value)}>
              <option value="">New driver</option>
              {r.matches.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({WHY[m.by]})
                </option>
              ))}
            </select>
          </Field>
        )}
        <button
          className="btn-accent"
          disabled={busy}
          onClick={() => act(() => api.post(`/admin/registrations/${r.id}/approve`, { driverId: driverId || null, number, updatedAt: r.updatedAt }), `${r.name} is confirmed.`)}
        >
          Confirm
        </button>
        <button className="btn-ghost" disabled={busy} onClick={() => setSending(!sending)}>
          Send back
        </button>
      </div>
      {sending && (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            act(() => api.post(`/admin/registrations/${r.id}/reject`, { note }), `Sent back to ${r.name}.`);
          }}
        >
          <Field label="What should they change?" className="min-w-0 flex-1">
            <input className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <button className="btn-danger" disabled={busy}>
            Send back
          </button>
        </form>
      )}
    </li>
  );
}
