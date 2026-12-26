import { api } from "../api/client.js";

// The bell on this device, as push messages (backend/src/lib/push.js, the
// receiving half is public/sw.js). Everything here is about ONE browser: a
// phone and a laptop are switched on separately.

const ON_KEY = "nabs_push_on"; // this browser was switched on by its owner

const TOPICS_KEY = "nabs_push_topics"; // its switches, as last saved

const lastTopics = () => {
  try {
    return JSON.parse(localStorage.getItem(TOPICS_KEY)) || undefined;
  } catch {
    return undefined;
  }
};

// The server knows a device by its address, and browsers change that without
// telling anyone. A new address would start with the standard switches, so the
// ones that were set always go along.
const save = async (sub, topics = lastTopics()) => {
  const answer = await api.pushSave(sub.toJSON(), topics);
  try {
    localStorage.setItem(TOPICS_KEY, JSON.stringify(answer.topics));
  } catch {
    /* no storage: a new address starts with the standard switches */
  }
  return answer.topics;
};

const remembered = () => {
  try {
    return localStorage.getItem(ON_KEY) === "1";
  } catch {
    return false;
  }
};
const remember = (on) => {
  try {
    if (on) localStorage.setItem(ON_KEY, "1");
    else localStorage.removeItem(ON_KEY);
  } catch {
    /* no storage: the subscription itself still says it */
  }
};

// The first version of the Android app that may show notifications
// (android/release.json). Older ones cannot even ask.
const APP_WITH_PUSH = 6;

// "ready", or why it cannot work here:
//   "ios-install"  Safari on an iPhone: only from the home screen icon
//   "app-update"   the Android app is older than notifications
//   "unsupported"  no push in this browser (or the dev server, which has no worker)
export function pushSupport() {
  let appVersion = 0;
  try {
    appVersion = Number(sessionStorage.getItem("nabs_android_appv")) || 0;
  } catch {
    /* no storage: then it is not known to be the app */
  }
  if (appVersion && appVersion < APP_WITH_PUSH) return "app-update";
  if (import.meta.env.PROD && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window) {
    return "ready";
  }
  const ua = navigator.userAgent || "";
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
  const installed = window.matchMedia?.("(display-mode: standalone)")?.matches || navigator.standalone;
  return ios && !installed ? "ios-install" : "unsupported";
}

async function currentSubscription() {
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) || null;
}

function keyBytes(base64url) {
  const b64 = base64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64url.length / 4) * 4, "=");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

const sameKey = (sub, key) => {
  const has = sub.options?.applicationServerKey;
  if (!has) return true; // the browser does not say: assume it is ours
  const a = new Uint8Array(has);
  return a.length === key.length && a.every((v, i) => v === key[i]);
};

async function subscribe() {
  // register() answers with the existing worker when there is one.
  await navigator.serviceWorker.register("/sw.js");
  const reg = await navigator.serviceWorker.ready;
  const key = keyBytes((await api.pushKey()).publicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}

// The switches of this device when it is on, else null.
export async function readPush() {
  if (pushSupport() !== "ready" || Notification.permission !== "granted") return null;
  const sub = await currentSubscription();
  if (!sub) return null;
  return save(sub);
}

const BLOCKED =
  "Notifications are blocked for this site. Allow them in your browser or phone settings, then try again.";

// This device's sign-up. Browsers drop one without telling the page, Chrome for
// one when the Android app takes the notifications over. It was switched on, so as
// long as they are allowed it simply signs up again.
async function subscriptionNow(topics) {
  const sub = await currentSubscription();
  if (sub) return sub;
  if (Notification.permission !== "granted") throw new Error(BLOCKED);
  const fresh = await subscribe();
  await save(fresh, topics);
  remember(true);
  return fresh;
}

// Must be called straight from a tap: browsers only ask for permission then.
export async function switchPushOn() {
  const answer = await Notification.requestPermission();
  if (answer !== "granted") {
    throw new Error(
      answer === "denied"
        ? BLOCKED
        : "Your browser did not get permission to show notifications."
    );
  }
  const sub = await subscribe();
  const topics = await save(sub);
  remember(true);
  return topics;
}

export async function savePushTopics(topics) {
  return save(await subscriptionNow(topics), topics);
}

export async function testPush(topics) {
  const sub = await subscriptionNow(topics);
  await api.pushTest(sub.endpoint);
}

export async function switchPushOff() {
  remember(false);
  const sub = await currentSubscription();
  if (!sub) return;
  await api.pushRemove(sub.endpoint).catch(() => {});
  await sub.unsubscribe();
}

// Signing out: the next person on this browser must not get the last one's
// notes. Ending the subscription is enough, the server drops a dead address
// the first time it is refused.
export async function dropPush() {
  remember(false);
  try {
    localStorage.removeItem(TOPICS_KEY); // nor their switches
    if ("serviceWorker" in navigator) await (await currentSubscription())?.unsubscribe();
  } catch {
    /* nothing to end */
  }
}

// Once per page load for a signed-in member: browsers renew addresses now and
// then, and the server has to hear the new one.
let synced = false;
export async function syncPush() {
  if (synced || !remembered() || pushSupport() !== "ready" || Notification.permission !== "granted") return;
  synced = true;
  try {
    await save(await subscribe());
  } catch {
    /* the next visit tries again */
  }
}
