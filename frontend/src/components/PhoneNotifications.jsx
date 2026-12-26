import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Notice } from "./ui.jsx";
import { pushSupport, readPush, savePushTopics, switchPushOff, switchPushOn, testPush } from "../utils/phonePush.js";

// "Notifications on this device" in the settings: on/off, what may ring, and a
// test. Keys as in backend/src/lib/push.js (PUSH_TOPICS).
const TOPICS = [
  { key: "races", label: "Race reminders", hint: "Race day, sign-up open" },
  { key: "results", label: "Results", hint: "Results and photos are up" },
  { key: "personal", label: "Just for you", hint: "Replies, reports, seats, unlocks" },
  { key: "newgames", label: "New daily games", hint: "At midnight German time, when they come out" },
  { key: "daily", label: "Daily games reminder", hint: "At 18:00 German time, if you have games left" },
  { key: "games", label: "Chess and duels", hint: "Challenges and your move" },
  { key: "news", label: "League news", hint: "Articles, downloads, announcements" },
];

const BUTTON =
  "flex w-full items-center justify-between rounded-xl border border-border bg-surface2 px-4 py-3 text-left text-sm font-semibold text-dark transition hover:border-accent/40 disabled:opacity-60";

export default function PhoneNotifications() {
  const [support] = useState(pushSupport);
  const [topics, setTopics] = useState(null); // null = off
  const [busy, setBusy] = useState(support === "ready"); // reading counts
  const [turningOn, setTurningOn] = useState(false); // the first time can take a good ten seconds
  const [note, setNote] = useState(null); // { kind, text }
  const box = useRef(null);
  const { hash } = useLocation();

  useEffect(() => {
    if (support !== "ready") return undefined;
    let alive = true;
    readPush()
      .then((t) => alive && setTopics(t))
      .catch(() => {})
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
  }, [support]);

  // The bell links straight to this card.
  useEffect(() => {
    if (hash === "#phone") box.current?.scrollIntoView({ block: "center" });
  }, [hash]);

  async function run(job, done) {
    setBusy(true);
    setNote(null);
    try {
      await job();
      if (done) setNote({ kind: "success", text: done });
    } catch (e) {
      setNote({ kind: "error", text: e?.message || "That did not work. Please try again." });
    } finally {
      setBusy(false);
    }
  }

  const turnOn = () => {
    setTurningOn(true);
    run(async () => setTopics(await switchPushOn())).finally(() => setTurningOn(false));
  };
  const toggle = (key) =>
    run(async () => setTopics(await savePushTopics(topics.includes(key) ? topics.filter((t) => t !== key) : [...topics, key])));

  return (
    <div ref={box} id="phone" className="space-y-3">
      {support === "ios-install" && (
        <p className="text-sm leading-relaxed text-medium">
          On an iPhone or iPad this works from the home screen icon.{" "}
          <Link to="/app" className="font-semibold text-accent hover:underline">Add NABS to your home screen</Link>, open
          it from there and come back to this setting.
        </p>
      )}
      {support === "app-update" && (
        <p className="text-sm leading-relaxed text-medium">
          Your NABS app is too old for this.{" "}
          <a href="/android.apk" className="font-semibold text-accent hover:underline">Get the new version</a>, install it
          over the old one and come back to this setting.
        </p>
      )}
      {support === "unsupported" && (
        <p className="text-sm leading-relaxed text-medium">This browser can&apos;t show notifications from the site.</p>
      )}

      {support === "ready" && !topics && (
        <button type="button" disabled={busy} onClick={turnOn} className={BUTTON}>
          {turningOn ? "Turning on…" : "Turn on notifications"}
        </button>
      )}

      {support === "ready" && topics && (
        <>
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface2">
            {TOPICS.map((t) => (
              <li key={t.key}>
                <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3">
                  <span>
                    <span className="block text-sm font-semibold text-dark">{t.label}</span>
                    <span className="block text-xs text-light">{t.hint}</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={topics.includes(t.key)}
                    disabled={busy}
                    onChange={() => toggle(t.key)}
                    className="h-5 w-5 shrink-0 accent-brand"
                  />
                </label>
              </li>
            ))}
          </ul>
          <div className="grid gap-2 sm:grid-cols-2">
            <button type="button" disabled={busy} onClick={() => run(() => testPush(topics), "Sent. It should arrive in a few seconds.")} className={BUTTON}>
              Send a test
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => run(async () => { await switchPushOff(); setTopics(null); })}
              className={BUTTON}
            >
              Turn off
            </button>
          </div>
        </>
      )}
      {note && <Notice kind={note.kind}>{note.text}</Notice>}
    </div>
  );
}
