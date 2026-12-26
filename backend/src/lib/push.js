// ---------------------------------------------------------------------------
// The bell on the phone: Web Push.
//
// Every bell entry is written by dbCreateNotification (lib/notifications.js),
// and that is the one place that calls pushNotification() here. A member
// switches it on per device (Settings -> On this device); the browser hands
// over an address at its maker's push service (Google, Apple, Mozilla,
// Microsoft) plus two keys, and that row is a PushDevice. The message itself
// is encrypted for that browser, so the push service only sees that one came.
//
// The same thing reaches the Android app, which is the site in the phone's
// browser, and an iPhone that has the site on its home screen (iOS 16.4+).
//
// The server's own key pair (VAPID) is made once and kept in the Setting
// table. It must stay the same: devices are signed up against it, and a new
// one would silently cut every phone off until its owner opens the site again.
// ---------------------------------------------------------------------------
import { generateVAPIDKeys, sendNotification } from "web-push";
import { IS_DEPLOYED } from "./deployment.js";
import { getBannedSet } from "./members.js";

const VAPID_KEY = "push_vapid";
const MAX_DEVICES = 10; // per member; the oldest goes
const SEND_AT_ONCE = 25;
// A short wait before sending: an article's "you are in it" note is written
// just after the broadcast about the same article and replaces it, and a chess
// move can be answered (and its note withdrawn) within seconds.
const SEND_DELAY_MS = 4000;

// A laptop running on a copy of the live database has every member's phone in
// it. Only the real site may ring them; PUSH_ON=1 switches it on elsewhere.
export const PUSH_ENABLED = IS_DEPLOYED || process.env.PUSH_ON === "1";

// What a member can switch per device, and what a new device starts with.
// "newgames" says at midnight that the daily games are out, "daily" is the evening
// reminder about the ones still open (services/gameReminder.js).
export const PUSH_TOPICS = ["races", "results", "personal", "newgames", "daily", "games", "news"];
export const PUSH_DEFAULT_TOPICS = ["races", "results", "personal"];

export function sanitizeTopics(input) {
  if (!Array.isArray(input)) return null;
  return PUSH_TOPICS.filter((t) => input.includes(t));
}

// Which switch a bell entry belongs to. null = never leaves the site: ADMIN
// rows are not shown in the bell either.
export function topicFor({ type, recipientId = null }) {
  if (type === "ADMIN") return null;
  if (type === "CHESS" || type === "DUEL") return "games";
  if (type === "NEWS" || type === "DOWNLOAD" || type === "ANNOUNCE") return "news";
  if (recipientId) return "personal";
  if (type === "REMINDER") return "races";
  if (type === "RESULTS" || type === "PHOTOS") return "results";
  if (type === "MARKET") return "races"; // a free seat, told to everybody
  return "news";
}

// The server posts to whatever address a device names, so only the browser
// makers' own push services are accepted.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];

const KEY_RE = /^[A-Za-z0-9_-]+={0,2}$/;

export function sanitizeSubscription(input) {
  const endpoint = typeof input?.endpoint === "string" ? input.endpoint : "";
  const { p256dh, auth } = input?.keys || {};
  if (!endpoint || endpoint.length > 1000) return null;
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
  if (!PUSH_HOSTS.some((re) => re.test(url.hostname))) return null;
  // An uncompressed P-256 point is 65 bytes, the auth secret 16.
  const bytes = (s) => (typeof s === "string" && KEY_RE.test(s) ? Buffer.from(s, "base64url").length : 0);
  if (bytes(p256dh) !== 65 || bytes(auth) !== 16) return null;
  return { endpoint: url.href, p256dh, auth };
}

export async function ensurePushTable(prisma) {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "PushDevice" (
    "endpoint" TEXT NOT NULL PRIMARY KEY,
    "discordId" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "topics" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PushDevice_discordId_idx" ON "PushDevice"("discordId")`
  );
}

let vapid = null;
async function vapidKeys(prisma) {
  if (vapid) return vapid;
  const made = JSON.stringify(generateVAPIDKeys());
  // `update: {}`: whoever writes first wins, everybody uses the stored pair.
  const row = await prisma.setting.upsert({
    where: { key: VAPID_KEY },
    update: {},
    create: { key: VAPID_KEY, value: made },
  });
  vapid = JSON.parse(row.value);
  return vapid;
}

export const pushPublicKey = async (prisma) => (await vapidKeys(prisma)).publicKey;

const parseTopics = (raw) => {
  try {
    return sanitizeTopics(JSON.parse(raw)) || [];
  } catch {
    return [];
  }
};

// Sign a device up, or bring it up to date. topics null = keep what it has.
// A device belongs to whoever is signed in on it now.
export async function savePushDevice(prisma, discordId, sub, topics = null) {
  const [had] = await prisma.$queryRawUnsafe(
    `SELECT "discordId", "topics" FROM "PushDevice" WHERE "endpoint" = ?`, sub.endpoint
  );
  const keep = had && had.discordId === discordId ? parseTopics(had.topics) : PUSH_DEFAULT_TOPICS;
  const use = topics || keep;
  await prisma.$executeRawUnsafe(
    `INSERT INTO "PushDevice" ("endpoint","discordId","p256dh","auth","topics","createdAt") VALUES (?,?,?,?,?,?)
     ON CONFLICT("endpoint") DO UPDATE SET "discordId" = excluded."discordId", "p256dh" = excluded."p256dh",
       "auth" = excluded."auth", "topics" = excluded."topics"`,
    sub.endpoint, discordId, sub.p256dh, sub.auth, JSON.stringify(use), new Date().toISOString()
  );
  await prisma.$executeRawUnsafe(
    `DELETE FROM "PushDevice" WHERE "discordId" = ? AND "endpoint" <> ? AND "endpoint" NOT IN (
       SELECT "endpoint" FROM "PushDevice" WHERE "discordId" = ? AND "endpoint" <> ?
       ORDER BY "createdAt" DESC LIMIT ${MAX_DEVICES - 1})`,
    discordId, sub.endpoint, discordId, sub.endpoint
  );
  return use;
}

export async function removePushDevice(prisma, discordId, endpoint) {
  await prisma.$executeRawUnsafe(
    `DELETE FROM "PushDevice" WHERE "endpoint" = ? AND "discordId" = ?`, String(endpoint || ""), discordId
  );
}

export async function forgetPushMember(prisma, discordId) {
  await prisma.$executeRawUnsafe(`DELETE FROM "PushDevice" WHERE "discordId" = ?`, discordId);
}

async function sendTo(prisma, device, message, { ttl, urgency }) {
  const keys = await vapidKeys(prisma);
  try {
    await sendNotification(
      { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
      JSON.stringify(message),
      {
        vapidDetails: {
          subject: "https://nabsracing.com",
          publicKey: keys.publicKey,
          privateKey: keys.privateKey,
        },
        TTL: ttl,
        urgency,
        timeout: 10_000,
      }
    );
    return true;
  } catch (e) {
    // Gone for good: uninstalled, switched off in the browser, signed out.
    if (e?.statusCode === 404 || e?.statusCode === 410) {
      await prisma
        .$executeRawUnsafe(`DELETE FROM "PushDevice" WHERE "endpoint" = ?`, device.endpoint)
        .catch(() => {});
    } else {
      console.warn(`[push] ${new URL(device.endpoint).hostname}: ${e?.statusCode || e?.message || e}`);
    }
    return false;
  }
}

const HOUR = 3600;
// How long the push service keeps trying a phone that is off. "Starting soon"
// must not arrive the next morning.
const deliveryFor = (type) =>
  type === "REMINDER" ? { ttl: 3 * HOUR, urgency: "high" } : { ttl: 24 * HOUR, urgency: "normal" };

// The devices one entry goes to, by recipient, switch, ban, and the bell's own
// rule that a member named in an article hears about it once.
export async function devicesFor(prisma, n) {
  const topic = topicFor(n);
  if (!topic) return [];
  const rows = n.recipientId
    ? await prisma.$queryRawUnsafe(`SELECT * FROM "PushDevice" WHERE "discordId" = ?`, String(n.recipientId))
    : await prisma.$queryRawUnsafe(`SELECT * FROM "PushDevice"`);
  let out = rows.filter((d) => parseTopics(d.topics).includes(topic));
  if (!out.length) return out;
  const banned = await getBannedSet(prisma);
  out = out.filter((d) => !banned.has(d.discordId));
  if (n.type === "NEWS" && !n.recipientId && n.link) {
    const named = await prisma.$queryRawUnsafe(
      `SELECT "recipientId" FROM "Notification" WHERE "type" = 'MENTION' AND "link" = ?`, n.link
    );
    const skip = new Set(named.map((r) => r.recipientId));
    out = out.filter((d) => !skip.has(d.discordId));
  }
  return out;
}

// Who makes the push service of an address, in words an admin knows.
export function platformOf(endpoint) {
  const host = new URL(endpoint).hostname;
  if (host.endsWith("push.apple.com")) return "apple";
  if (host.endsWith("mozilla.com")) return "firefox";
  if (host.endsWith("notify.windows.com")) return "windows";
  return "google";
}

// The numbers for the admin's statistics page. Counts only, no names: who
// wants to be rung about what is the member's own business.
export async function pushStats(prisma) {
  const banned = await getBannedSet(prisma);
  const devices = (await prisma.$queryRawUnsafe(`SELECT * FROM "PushDevice"`)).filter((d) => !banned.has(d.discordId));
  const [{ n }] = await prisma.$queryRawUnsafe(`SELECT COUNT(*) AS n FROM "MemberAccount" WHERE COALESCE("banned", 0) = 0`);
  const people = (rows) => new Set(rows.map((d) => d.discordId)).size;
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  return {
    accounts: Number(n),
    members: people(devices),
    devices: devices.length,
    newDevices: devices.filter((d) => d.createdAt >= weekAgo).length,
    topics: PUSH_TOPICS.map((key) => ({ key, members: people(devices.filter((d) => parseTopics(d.topics).includes(key))) })),
    platforms: ["apple", "google", "windows", "firefox"].map((key) => ({
      key,
      devices: devices.filter((d) => platformOf(d.endpoint) === key).length,
    })),
  };
}

// Every device with that switch on.
export async function devicesWith(prisma, topic) {
  const rows = await prisma.$queryRawUnsafe(`SELECT * FROM "PushDevice"`);
  return rows.filter((d) => parseTopics(d.topics).includes(topic));
}

// jobs: [{ device, message }]. Answers how many arrived at a push service.
export async function sendToAll(prisma, jobs, delivery) {
  let sent = 0;
  for (let i = 0; i < jobs.length; i += SEND_AT_ONCE) {
    const done = await Promise.all(
      jobs.slice(i, i + SEND_AT_ONCE).map((j) => sendTo(prisma, j.device, j.message, delivery))
    );
    sent += done.filter(Boolean).length;
  }
  return sent;
}

export async function deliver(prisma, n) {
  // Withdrawn while it waited: nothing to tell any more.
  const still = await prisma.$queryRawUnsafe(`SELECT 1 AS x FROM "Notification" WHERE "id" = ?`, n.id);
  if (!still.length) return 0;
  const devices = await devicesFor(prisma, n);
  // The tag lets a newer note about the same thing replace the older one on
  // the lock screen instead of piling up.
  const message = { title: n.title, body: n.body || "", link: n.link || "/", tag: n.dedupeKey || n.id };
  return sendToAll(prisma, devices.map((device) => ({ device, message })), deliveryFor(n.type));
}

// Called for every NEW bell entry. Returns at once; never throws.
export function pushNotification(prisma, n) {
  if (!PUSH_ENABLED || !topicFor(n)) return;
  setTimeout(() => {
    deliver(prisma, n).catch((e) => console.warn("[push]", e?.message || e));
  }, SEND_DELAY_MS).unref();
}

// "Send a test" in the settings: to the asking device alone, and allowed on a
// laptop too, because it can only ring the phone that asked.
export async function sendTestPush(prisma, discordId, endpoint) {
  const [device] = await prisma.$queryRawUnsafe(
    `SELECT * FROM "PushDevice" WHERE "endpoint" = ? AND "discordId" = ?`, String(endpoint || ""), discordId
  );
  if (!device) return false;
  return sendTo(
    prisma,
    device,
    // Says who it is from and why it came: Chrome on Android reads title and text,
    // and hid the old wording ("It works") behind a "possible spam" warning.
    {
      title: "NABS Racing League: your test",
      body: "You tapped Send a test in your profile settings. Race reminders and results look like this.",
      link: "/",
      tag: "push-test",
    },
    { ttl: 60, urgency: "high" }
  );
}
