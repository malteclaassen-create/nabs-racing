import { Link } from "react-router-dom";
import { useRef, useState } from "react";
import { useSite, useApi } from "../site.jsx";
import { api } from "../api.js";
import { fileSize } from "../format.js";
import { Loading, ErrorBox, Empty, PageHeader, SeasonPicker, DriverName, TeamName, rise } from "../components/ui.jsx";
import DiscordButton from "../components/DiscordButton.jsx";

const STATUS = {
  PENDING: ["Waiting for a check", "border-amber-400/50 text-amber-300"],
  APPROVED: ["Approved", "border-emerald-400/50 text-emerald-300"],
  REJECTED: ["Needs changes", "border-red-400/50 text-red-300"],
};

export function StatusPill({ status }) {
  const [label, tone] = STATUS[status] || STATUS.PENDING;
  return <span className={`rounded-full border px-2 py-0.5 text-[10px] font-black uppercase ${tone}`}>{label}</span>;
}

// The series' liveries: the approved ones as a gallery, and for a signed-in
// driver their own, with a form to send one in (or a new one).
export default function Liveries() {
  const { series, scope } = useSite();
  const { data, error, loading, reload } = useApi(series ? `/liveries${scope}` : null);
  if (!series || (loading && !data)) return <Loading />;
  if (error) return <ErrorBox error={error} />;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow={`${series.name} · ${data.season?.name ?? ""}`} title="Liveries">
        <SeasonPicker />
      </PageHeader>

      {data.season && <MyLivery data={data} onChange={reload} />}

      <section>
        <h2 className="h2 mb-3">On the grid</h2>
        {data.liveries.length === 0 ? (
          <Empty>No liveries approved for this season yet.</Empty>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.liveries.map((l, i) => (
              <li key={l.id} {...rise(i, 50)} className="card rise overflow-hidden">
                <a href={l.previewUrl} target="_blank" rel="noopener noreferrer" className="block bg-black/30">
                  <img src={l.previewUrl} alt={`${l.driver.name}'s livery`} loading="lazy" className="aspect-video w-full object-cover" />
                </a>
                <div className="space-y-1 p-4">
                  <DriverName driver={l.driver} season={data.season.id} />
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
                    {l.team && <TeamName team={l.team} />}
                    {l.car && <span>{l.car}</span>}
                  </div>
                  {l.note && <p className="pt-1 text-sm text-muted">{l.note}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function MyLivery({ data, onChange }) {
  const { me } = useSite();
  const { mine, limits } = data;
  const [open, setOpen] = useState(false);

  if (!me.user) {
    return (
      <section className="card flex flex-wrap items-center justify-between gap-4 p-6">
        <div>
          <h2 className="h2">Send in your livery</h2>
          <p className="text-sm text-muted">Sign in with Discord to upload your skin for this season.</p>
        </div>
        <DiscordButton>Sign in</DiscordButton>
      </section>
    );
  }
  if (!data.linked) {
    return (
      <section className="card p-6">
        <h2 className="h2">Send in your livery</h2>
        <p className="text-sm text-muted">Your Discord account isn't linked to a driver yet. Once you are registered you can upload your skin here.</p>
        <Link to="/register" className="btn-accent mt-4 inline-flex">
          {me.user.registration === "PENDING" ? "See your registration" : "Register as a driver"}
        </Link>
      </section>
    );
  }
  if (!data.canSubmit) return null;

  return (
    <section className="card p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="h2">Your livery</h2>
          {!mine && <p className="text-sm text-muted">You haven't sent one in for {data.season.name} yet.</p>}
        </div>
        {mine && !open && (
          <button type="button" className="btn border border-line text-sm" onClick={() => setOpen(true)}>
            Send a new version
          </button>
        )}
      </div>

      {mine && (
        <div className="mt-4 flex flex-wrap gap-4">
          <img src={mine.previewUrl} alt="Your livery" className="aspect-video w-full max-w-xs rounded-xl object-cover" />
          <div className="space-y-2 text-sm">
            <StatusPill status={mine.status} />
            <div className="text-muted">
              {mine.originalName} · {fileSize(mine.sizeBytes)}
              {mine.car && ` · ${mine.car}`}
            </div>
            {mine.reviewNote && (
              <p className="rounded-lg border border-line px-3 py-2">
                <span className="text-xs font-bold uppercase text-muted">From the admin: </span>
                {mine.reviewNote}
              </p>
            )}
            {mine.status === "PENDING" && <p className="text-muted">An admin will look at it before it goes on the server.</p>}
            <button
              type="button"
              className="text-xs text-muted underline hover:text-red-300"
              onClick={async () => {
                if (!window.confirm("Take your livery back? The files are deleted.")) return;
                await api.del(`/liveries/${mine.id}`);
                onChange();
              }}
            >
              Take it back
            </button>
          </div>
        </div>
      )}

      {(!mine || open) && (
        <UploadForm
          seasonId={data.season.id}
          limits={limits}
          replacing={!!mine}
          onDone={() => {
            setOpen(false);
            onChange();
          }}
          onCancel={mine ? () => setOpen(false) : null}
        />
      )}
    </section>
  );
}

function UploadForm({ seasonId, limits, replacing, onDone, onCancel }) {
  const fileRef = useRef(null);
  const previewRef = useRef(null);
  const [f, setF] = useState({ car: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  return (
    <form
      className="mt-5 grid gap-4 border-t border-line pt-5 sm:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const file = fileRef.current?.files?.[0];
        const preview = previewRef.current?.files?.[0];
        if (!file || !preview) return setError("Add both the skin archive and a picture.");
        if (file.size > limits.archiveMb * 1024 * 1024) return setError(`The archive is too big (at most ${limits.archiveMb} MB).`);
        if (preview.size > limits.previewMb * 1024 * 1024) return setError(`The picture is too big (at most ${limits.previewMb} MB).`);
        const form = new FormData();
        form.append("seasonId", seasonId);
        form.append("car", f.car);
        form.append("note", f.note);
        form.append("file", file);
        form.append("preview", preview);
        setBusy(true);
        setError(null);
        try {
          await api.post("/liveries", form);
          onDone();
        } catch (err) {
          setError(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="block">
        <span className="label">Skin folder, packed ({limits.archive.join(", ")}, max {limits.archiveMb} MB)</span>
        <input ref={fileRef} type="file" accept={limits.archive.join(",")} className="input" required />
      </label>
      <label className="block">
        <span className="label">Picture of the car ({limits.image.join(", ")}, max {limits.previewMb} MB)</span>
        <input ref={previewRef} type="file" accept={limits.image.join(",")} className="input" required />
      </label>
      <label className="block">
        <span className="label">Car (optional)</span>
        <input className="input" placeholder="e.g. Formula RSS 3 V6" value={f.car} onChange={(e) => setF({ ...f, car: e.target.value })} maxLength={80} />
      </label>
      <label className="block">
        <span className="label">Note for the admin (optional)</span>
        <input className="input" placeholder="sponsor, number, anything to know" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} maxLength={500} />
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button className="btn-accent" disabled={busy}>
          {busy ? "Uploading…" : replacing ? "Send the new version" : "Send it in"}
        </button>
        {onCancel && (
          <button type="button" className="btn-ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
        {replacing && <span className="text-xs text-muted">The new version replaces the old one and needs a new check.</span>}
        {error && <p className="w-full text-sm text-red-300">{error}</p>}
      </div>
    </form>
  );
}
