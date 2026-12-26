import { useState } from "react";
import { Check, Minus, Plus, X } from "lucide-react";
import { CardBar } from "../components/ui.jsx";

// ---------------------------------------------------------------------------
// The winter training of Road to F1, and what a driver is good at. The rules
// are on the server (backend lib/roadSkills.js): it sends every way to spend the
// points, and this page sends back the number of the one that was put together.
// ---------------------------------------------------------------------------

function Level({ level, more = 0, most }) {
  return (
    <span className="mt-1.5 flex gap-0.5" role="img" aria-label={`${level + more} out of ${most}`}>
      {Array.from({ length: most }, (_, i) => (
        <span key={i} className={`h-2 flex-1 rounded-[2px] ${i < level ? "bg-accent" : i < level + more ? "bg-ok" : "bg-surface2 ring-1 ring-inset ring-border"}`} />
      ))}
    </span>
  );
}

export function Training({ career, busy, picked, onChoose }) {
  const { skills, training } = career;
  const [plan, setPlan] = useState(() => (picked != null ? training.plans[picked] : skills.map(() => 0)));
  const left = training.points - plan.reduce((a, b) => a + b, 0);
  const add = (i, by) => setPlan((p) => p.map((n, k) => (k === i ? n + by : n)));
  const option = training.plans.findIndex((p) => p.every((n, i) => n === plan[i]));
  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="font-display text-xl font-extrabold leading-tight tracking-tight text-dark sm:text-2xl">Winter training</h3>
          <p className="mt-2 text-sm leading-relaxed text-medium">There is not enough winter for everything. What you train decides which races suit you and which gambles pay off.</p>
        </div>
        <div className="shrink-0 text-right" role="status">
          <div className="font-display text-3xl font-extrabold leading-none tabular-nums text-dark">{left}</div>
          <div className="mt-1 text-xs text-light">{left === 1 ? "point left" : "points left"}</div>
        </div>
      </div>
      <ul className="divide-y divide-border rounded-xl border border-border">
        {skills.map((s, i) => (
          <li key={s.label} className="flex items-center gap-4 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="text-sm font-bold text-dark">{s.label}</span>
                <span className="font-mono text-sm font-bold tabular-nums text-dark">{s.level + plan[i]}</span>
              </div>
              <p className="text-xs text-light">{s.text}</p>
              <Level level={s.level} more={plan[i]} most={training.most} />
            </div>
            <div className="flex shrink-0 gap-1.5">
              <Step label={`Less ${s.label}`} Icon={Minus} disabled={busy || !plan[i]} onClick={() => add(i, -1)} />
              <Step label={`More ${s.label}`} Icon={Plus} disabled={busy || !left || s.level + plan[i] >= training.most} onClick={() => add(i, 1)} />
            </div>
          </li>
        ))}
      </ul>
      <button type="button" className="btn-primary h-11 w-full px-6 sm:w-auto" disabled={busy || option < 0} onClick={() => onChoose(option)}>
        {picked != null ? "Training is set" : "Train"}
      </button>
      <div className="rounded-xl border border-border"><HowItWorks career={career} /></div>
    </>
  );
}

const Step = ({ label, Icon, ...rest }) => (
  <button type="button" aria-label={label} className="grid h-11 w-11 place-items-center rounded-lg border border-border bg-surface text-dark transition hover:border-brand/60 disabled:opacity-35" {...rest}>
    <Icon className="h-4 w-4" aria-hidden="true" />
  </button>
);

// What each number does, in the words of the server, which knows the rules.
function HowItWorks({ career }) {
  return (
    <details>
      <summary className="cursor-pointer px-4 py-3 text-sm font-bold text-dark sm:px-5">What each stat does</summary>
      <dl className="space-y-3 px-4 pb-4 text-xs leading-relaxed sm:px-5">
        {[...career.skills.map((s) => ({ label: s.label, text: s.more })), ...career.rules].map((x) => (
          <div key={x.label}>
            <dt className="font-bold text-dark">{x.label}</dt>
            <dd className="text-medium">{x.text}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

// The career score so far and what it is made of; the same sum decides the
// list of best careers.
export function ScoreCard({ score }) {
  return (
    <section className="card">
      <CardBar title="Career score" right={<span className="font-mono text-sm font-bold tabular-nums text-dark">{score.total}</span>} />
      <ul className="divide-y divide-border">
        {score.parts.map((p) => (
          <li key={p.label} className="flex items-center gap-3 px-4 py-2 sm:px-5">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold text-dark">{p.label}</span>
              <span className="block text-xs tabular-nums text-light">{p.per > 1 ? `${p.count}, ${p.worth} for every ${p.per}` : `${p.count} × ${p.worth}`}</span>
            </span>
            <span className={`font-mono text-sm font-bold tabular-nums ${p.score ? "text-dark" : "text-light"}`}>{p.score}</span>
          </li>
        ))}
      </ul>
      <p className="border-t border-border px-4 py-3 text-xs leading-relaxed text-light sm:px-5">Only Formula 1 counts, apart from the junior titles.</p>
    </section>
  );
}

export function SkillsCard({ career }) {
  const { skills, me: { type } } = career;
  return (
    <section className="card">
      <CardBar title="Your driver" right={type && <span className="text-xs font-bold text-accent">{type}</span>} />
      <ul className="space-y-3 p-4 sm:p-5">
        {skills.map((s) => (
          <li key={s.label}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="font-bold text-dark">{s.label}</span>
              <span className="font-mono font-bold tabular-nums text-dark">{s.level}</span>
            </div>
            <p className="text-xs text-light">{s.text}</p>
            <Level level={s.level} most={10} />
          </li>
        ))}
      </ul>
      <div className="border-t border-border"><HowItWorks career={career} /></div>
      <p className="border-t border-border px-4 py-3 text-xs leading-relaxed text-light sm:px-5">Trained every winter. From 33 on, speed and fitness fade a little each year.</p>
    </section>
  );
}

// What the team asked for, and what came of it.
export function GoalResult({ goal }) {
  const Icon = goal.met ? Check : X;
  return (
    <div className="flex items-start gap-3 rounded-xl border border-border bg-surface2/50 p-4">
      <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${goal.met ? "text-ok" : "text-bad"}`} strokeWidth={3} aria-hidden="true" />
      <div>
        <p className="text-sm font-bold text-dark">{goal.met ? "Team goal reached" : "Team goal missed"}: {goal.text}</p>
        <p className="mt-0.5 text-sm leading-relaxed text-medium">
          {goal.met ? "People trust you, and there is a better car in it for next year." : goal.misses > 1 ? "That is two in a row. Nobody waits for a third." : "Miss the next one as well, and the seat is gone."}
        </p>
      </div>
    </div>
  );
}
