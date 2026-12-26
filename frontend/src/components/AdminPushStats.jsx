import { useCallback } from "react";
import { api } from "../api/client.js";
import { useApi } from "../hooks/useApi.js";
import { ErrorBox } from "./ui.jsx";

// Admin "Statistics -> Notifications": how many members get the bell on a
// phone or computer (backend lib/push.js, pushStats). Counts only, no names.

const TOPICS = {
  races: "Race reminders", results: "Results", personal: "Just for you",
  newgames: "New daily games", daily: "Daily games reminder", games: "Chess and duels", news: "League news",
};
// The push service only tells who made the browser, not the exact device.
const PLATFORMS = {
  apple: "iPhone, iPad and Mac", google: "Android and Chrome", windows: "Edge on Windows", firefox: "Firefox",
};

function Tile({ label, value, note }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-light">{label}</div>
      <div className="mt-1 font-display text-3xl font-black tabular-nums text-dark">{value}</div>
      <div className="text-xs text-light">{note}</div>
    </div>
  );
}

function Bars({ title, note, rows, total }) {
  return (
    <div className="card p-5">
      <h3 className="font-display text-lg font-bold text-dark">{title}</h3>
      <p className="mb-4 mt-0.5 text-xs text-light">{note}</p>
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.label} className="text-sm">
            <div className="flex justify-between gap-3">
              <span className="text-medium">{r.label}</span>
              <span className="font-mono tabular-nums text-dark">{r.n}</span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface2">
              <div className="h-full rounded-full bg-brand" style={{ width: `${total ? (r.n / total) * 100 : 0}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function AdminPushStats() {
  const { data, loading, error, reload } = useApi(useCallback(() => api.adminPushStats(), []));
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (loading || !data) return <p className="text-sm text-light">Counting…</p>;

  const share = data.accounts ? Math.round((data.members / data.accounts) * 100) : 0;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-light">Members who turned on notifications on a phone or computer, as of now.</p>
        <button type="button" className="btn-secondary py-1.5 text-sm" onClick={reload}>Refresh</button>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Tile label="Members" value={data.members} note={`${share}% of ${data.accounts} accounts`} />
        <Tile label="Devices" value={data.devices} note="Some use more than one" />
        <Tile label="New devices" value={data.newDevices} note="In the last 7 days, still on" />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Bars
          title="What they want to hear about"
          note="Members with that switch on"
          total={data.members}
          rows={data.topics.map((t) => ({ label: TOPICS[t.key] || t.key, n: t.members }))}
        />
        <Bars
          title="Where they get them"
          note="Devices by kind of browser"
          total={data.devices}
          rows={data.platforms.map((t) => ({ label: PLATFORMS[t.key] || t.key, n: t.devices }))}
        />
      </div>
      <p className="text-xs leading-relaxed text-light">
        Somebody who blocks notifications in their phone settings or deletes the app stays in here until the next
        message to them fails.
      </p>
    </div>
  );
}
