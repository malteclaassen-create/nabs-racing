import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";
import { useSite, useApi } from "../site.jsx";
import { COUNTRIES } from "../countries.js";
import { PageHeader, Loading, ErrorBox } from "../components/ui.jsx";
import DiscordButton from "../components/DiscordButton.jsx";

// A new driver sends in who they are; an admin confirms it (Admin, Members).
export default function Register() {
  const { me } = useSite();
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader eyebrow="Join the league" title="Register" />
      {me.user ? (
        <Mine key={me.user.id} />
      ) : (
        <section className="card space-y-4 p-6">
          <p className="text-muted">Sign in with Discord first, so we know who you are. Then fill in a short form and an admin confirms it.</p>
          <DiscordButton next="/register">Sign in with Discord</DiscordButton>
        </section>
      )}
    </div>
  );
}

function Mine() {
  const { me, reload: reloadSite, series } = useSite();
  const { data, error, reload } = useApi("/registration");
  const [editing, setEditing] = useState(false);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const reg = data.registration;
  const done = () => {
    setEditing(false);
    reload();
    reloadSite();
  };

  if (!data.canRegister) {
    return (
      <section className="card space-y-4 p-6">
        <h2 className="h2">You are registered</h2>
        <p className="text-muted">You drive as {me.user.driver?.name}. Sign up for the next race on its page.</p>
        <Link to={series ? `/series/${series.slug}/races` : "/"} className="btn-accent inline-flex">
          To the races
        </Link>
      </section>
    );
  }
  if (reg?.status === "PENDING" && !editing) return <Waiting reg={reg} seasons={data.seasons} onEdit={() => setEditing(true)} onChange={done} />;
  return (
    <section className="card p-6">
      {reg?.status === "REJECTED" && (
        <p className="mb-5 rounded-xl border border-line bg-bg p-4 text-sm text-amber-300">
          An admin sent your registration back{reg.reviewNote ? `: ${reg.reviewNote}` : "."} Change it and send it again.
        </p>
      )}
      <Form data={data} onSaved={done} onCancel={editing ? () => setEditing(false) : null} />
    </section>
  );
}

function Waiting({ reg, seasons, onEdit, onChange }) {
  const [error, setError] = useState(null);
  const season = seasons.find((s) => s.id === reg.seasonId);
  const facts = [
    ["Name", reg.name],
    ["Number", reg.number ?? "none"],
    ["Country", COUNTRIES.find((c) => c.code === reg.country)?.name ?? reg.country ?? "none"],
    ["Steam id", reg.steamId],
    ["Series", season ? `${season.series} · ${season.name}` : "none picked"],
  ];
  return (
    <section className="card space-y-5 p-6">
      <div>
        <h2 className="h2">Waiting for an admin</h2>
        <p className="text-sm text-muted">You can already sign up for races. You get your place once this is confirmed.</p>
      </div>
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt className="label">{k}</dt>
            <dd className="break-words font-semibold">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-3">
        <button className="btn-ghost" onClick={onEdit}>
          Change it
        </button>
        <button
          className="btn-ghost"
          onClick={() =>
            window.confirm("Take your registration back?") &&
            api
              .del("/registration")
              .then(onChange)
              .catch((e) => setError(e.message))
          }
        >
          Take it back
        </button>
      </div>
      {error && <p className="text-sm text-red-300">{error}</p>}
    </section>
  );
}

function Form({ data, onSaved, onCancel }) {
  const { me } = useSite();
  const reg = data.registration;
  const [f, setF] = useState({
    name: reg?.name ?? me.user.driver?.name ?? me.user.name ?? "",
    number: reg?.number ?? "",
    country: reg?.country ?? "",
    steamId: reg?.steamId ?? "",
    seasonId: reg ? (reg.seasonId ?? "") : data.seasons.length === 1 ? data.seasons[0].id : "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => setError(null), [f]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.put("/registration", f);
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={submit}>
      <label className="block sm:col-span-2">
        <span className="label">Driver name</span>
        <input className="input" value={f.name} onChange={set("name")} minLength={2} maxLength={40} required autoComplete="nickname" />
      </label>
      <label className="block">
        <span className="label">Number (optional)</span>
        <input className="input" inputMode="numeric" maxLength={3} value={f.number} onChange={set("number")} placeholder="0 to 999" />
      </label>
      <label className="block">
        <span className="label">Country (optional)</span>
        <select className="input" value={f.country} onChange={set("country")}>
          <option value="">Not given</option>
          {COUNTRIES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block sm:col-span-2">
        <span className="label">Steam id</span>
        <input className="input font-mono" value={f.steamId} onChange={set("steamId")} placeholder="7656119..." required aria-describedby="steam-help" />
      </label>
      <p id="steam-help" className="-mt-2 text-sm text-muted sm:col-span-2">
        17 digits. In Steam, click your name at the top right and open Account details: it stands under your account name. The race server lets you in by this id. Only the
        admins see it.
      </p>
      <label className="block sm:col-span-2">
        <span className="label">Series you want to race in</span>
        <select className="input" value={f.seasonId} onChange={set("seasonId")}>
          <option value="">Not sure yet</option>
          {data.seasons.map((s) => (
            <option key={s.id} value={s.id}>
              {s.series} · {s.name}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button className="btn-accent" disabled={busy}>
          Send
        </button>
        {onCancel && (
          <button type="button" className="btn-ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-300">
            {error}
          </p>
        )}
      </div>
    </form>
  );
}
