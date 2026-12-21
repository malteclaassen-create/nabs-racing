import { useEffect, useState } from "react";
import { api } from "../../api/client.js";
import { DriverAvatar } from "../ui.jsx";
import SlidingTabs from "../SlidingTabs.jsx";
import { SCORED } from "./common.jsx";

// Today's board for one game, and the points of the last seven days added up.
// Only signed-in members are on it. `refresh` changes when a go is finished,
// so your own line turns up without a reload.
export default function Board({ game, refresh }) {
  const [data, setData] = useState(null);
  const [tab, setTab] = useState("today");

  useEffect(() => {
    let live = true;
    api
      .gameBoard(game)
      .then((d) => live && setData(d))
      .catch(() => live && setData({ today: [], week: [], me: null }));
    return () => {
      live = false;
    };
  }, [game, refresh]);

  const rows = tab === "today" ? data?.today || [] : data?.week || [];
  return (
    <section className="card p-4 sm:p-5" aria-labelledby="board-title">
      <div className="flex items-center justify-between gap-3">
        <h2 id="board-title" className="font-display text-base font-extrabold uppercase tracking-tight text-dark">
          Leaderboard
        </h2>
        <SlidingTabs
          value={tab}
          onChange={setTab}
          items={[
            { key: "today", label: "Today" },
            { key: "week", label: "7 days" },
          ]}
          wrapClassName="inline-flex shrink-0 rounded-xl border border-border bg-card p-1"
          btnClassName="whitespace-nowrap px-2.5 py-1 text-xs"
        />
      </div>
      {data?.me && (
        <p className="mt-2 font-mono text-[11px] font-bold uppercase tracking-wider text-light">
          You: {data.me.played} played · {SCORED.has(game) ? `best ${data.me.best}` : `${data.me.wins} solved`} · streak {data.me.streak}
        </p>
      )}
      {!data ? (
        <div className="mt-3 space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-8 rounded" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="mt-3 text-sm text-light">{tab === "today" ? "Nobody has finished today's yet." : "Nothing played this week yet."}</p>
      ) : (
        <ol className="mt-3 space-y-1">
          {rows.map((r, i) => (
            <li key={i} className={`flex items-center gap-3 rounded-lg px-2 py-1.5 ${r.you ? "bg-brand/10" : ""}`}>
              <span className="w-5 text-right font-mono text-xs font-bold tabular-nums text-light">{i + 1}</span>
              <DriverAvatar name={r.name} photoUrl={r.avatar} size={26} />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-dark">{r.name}</span>
              {tab === "today" ? (
                <span className="font-mono text-sm font-bold tabular-nums text-dark">{r.score}</span>
              ) : (
                <span className="text-right">
                  <span className="font-mono text-sm font-bold tabular-nums text-dark">{r.points}</span>
                  <span className="ml-1.5 text-xs text-light">{r.played}d</span>
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
