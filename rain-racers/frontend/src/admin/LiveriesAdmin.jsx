import { useState } from "react";
import { api } from "../api.js";
import { dateTime, fileSize } from "../format.js";
import { useScope } from "./scope.jsx";
import { useAdminList, useAction, Message, Section, confirmDelete } from "./common.jsx";
import { StatusPill } from "../pages/Liveries.jsx";

// The liveries drivers sent in for the season picked at the top: look at
// the picture, download the skin, approve it (it shows in the gallery) or
// send it back with a note.
export default function LiveriesAdmin() {
  const { currentSeason } = useScope();
  const { data, error, reload } = useAdminList(currentSeason ? `/admin/liveries?season=${currentSeason.id}` : null);
  if (!currentSeason) return <Section title="Liveries">Pick a season at the top.</Section>;
  if (error) return <Section title="Liveries">{error.message}</Section>;
  const list = data || [];
  const waiting = list.filter((l) => l.status === "PENDING").length;

  return (
    <Section title={`Liveries · ${currentSeason.name}`}>
      <p className="mb-5 text-sm text-muted">
        Drivers send in their skin on the series' Liveries page (signed in with Discord, linked to a driver). Approved ones show in the gallery there; the archives
        only ever come to you here.
        {waiting > 0 && <span className="ml-1 font-bold text-amber-300">{waiting} waiting for a check.</span>}
      </p>
      {list.length === 0 ? (
        <p className="text-sm text-muted">Nobody has sent a livery in for this season yet.</p>
      ) : (
        <ul className="space-y-4">
          {list.map((l) => (
            <LiveryRow key={l.id} livery={l} onChange={reload} />
          ))}
        </ul>
      )}
    </Section>
  );
}

function LiveryRow({ livery: l, onChange }) {
  const { busy, message, run } = useAction();
  const [note, setNote] = useState(l.reviewNote ?? "");
  const set = (status) => run(() => api.put(`/admin/liveries/${l.id}`, { status, reviewNote: note }), status === "APPROVED" ? "Approved." : status === "REJECTED" ? "Sent back." : "Saved.").then(onChange);

  return (
    <li className="flex flex-col gap-4 rounded-xl border border-line p-4 md:flex-row">
      <a href={l.previewUrl} target="_blank" rel="noopener noreferrer" className="shrink-0">
        <img src={l.previewUrl} alt={`${l.driver.name}'s livery`} className="aspect-video w-full rounded-lg object-cover md:w-64" />
      </a>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold">{l.driver.name}</span>
          {l.team && <span className="text-sm text-muted">{l.team.name}</span>}
          <StatusPill status={l.status} />
        </div>
        <div className="text-sm text-muted">
          {l.car && `${l.car} · `}
          {l.originalName} · {fileSize(l.sizeBytes)} · sent {dateTime(l.updatedAt)}
          {l.submittedBy && ` by ${l.submittedBy.name}`}
        </div>
        {l.note && <p className="text-sm">“{l.note}”</p>}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <a className="btn border border-line text-sm" href={`/api/admin/liveries/${l.id}/file`}>
            Download skin
          </a>
          <input className="input min-w-0 flex-1 basis-56" placeholder="Note to the driver (e.g. what to change)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          <button type="button" className="btn-accent text-sm" disabled={busy || l.status === "APPROVED"} onClick={() => set("APPROVED")}>
            Approve
          </button>
          <button type="button" className="btn border border-red-400/50 text-sm text-red-300" disabled={busy} onClick={() => set("REJECTED")}>
            Send back
          </button>
          <button
            type="button"
            className="btn-ghost text-sm text-muted hover:text-red-300"
            disabled={busy}
            onClick={() => confirmDelete(`${l.driver.name}'s livery`) && run(() => api.del(`/admin/liveries/${l.id}`)).then(onChange)}
          >
            Delete
          </button>
        </div>
        <Message message={message} />
      </div>
    </li>
  );
}
