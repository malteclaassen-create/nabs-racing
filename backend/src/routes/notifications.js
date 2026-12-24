// ---------------------------------------------------------------------------
// The nav-bar bell, member-only (broadcasts are league-internal news like new
// downloads, and personal rows are tied to the Discord id anyway). The nav
// polls /count once a minute; the full list loads when the bell is opened,
// which also marks everything seen.
// ---------------------------------------------------------------------------
import { Router } from "express";
import prisma from "../lib/prisma.js";
import { requireUser } from "../middleware/auth.js";
import {
  dbListNotificationsFor,
  dbUnreadCount,
  dbMarkNotificationsSeen,
  ensureRaceReminders,
} from "../lib/notifications.js";

import {
  pushPublicKey,
  removePushDevice,
  sanitizeSubscription,
  sanitizeTopics,
  savePushDevice,
  sendTestPush,
} from "../lib/push.js";

const router = Router();
router.use(requireUser);

// GET /api/notifications -> { items, unread }
router.get("/", async (req, res, next) => {
  try {
    await ensureRaceReminders(prisma);
    const [items, unread] = await Promise.all([
      dbListNotificationsFor(prisma, req.user.discordId),
      dbUnreadCount(prisma, req.user.discordId),
    ]);
    res.json({ items, unread });
  } catch (e) {
    next(e);
  }
});

// GET /api/notifications/count -> { unread } (the cheap 60s poll)
router.get("/count", async (req, res, next) => {
  try {
    await ensureRaceReminders(prisma);
    res.json({ unread: await dbUnreadCount(prisma, req.user.discordId) });
  } catch (e) {
    next(e);
  }
});

// POST /api/notifications/seen -> everything up to now counts as read.
router.post("/seen", async (req, res, next) => {
  try {
    await dbMarkNotificationsSeen(prisma, req.user.discordId);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// --- on the phone (lib/push.js) ----------------------------------------------

// GET /api/notifications/push -> { publicKey } (what a browser signs up against)
router.get("/push", async (req, res, next) => {
  try {
    res.json({ publicKey: await pushPublicKey(prisma) });
  } catch (e) {
    next(e);
  }
});

// POST /api/notifications/push { subscription, topics? } -> { topics }
// Switches this device on, changes its switches, or (no topics) just confirms it.
router.post("/push", async (req, res, next) => {
  try {
    const sub = sanitizeSubscription(req.body?.subscription);
    if (!sub) return res.status(400).json({ error: "This browser's notification address was not accepted" });
    const topics = await savePushDevice(prisma, String(req.user.discordId), sub, sanitizeTopics(req.body?.topics));
    res.json({ topics });
  } catch (e) {
    next(e);
  }
});

// POST /api/notifications/push/remove { endpoint }
router.post("/push/remove", async (req, res, next) => {
  try {
    await removePushDevice(prisma, String(req.user.discordId), req.body?.endpoint);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// POST /api/notifications/push/test { endpoint } -> one message to this device
const testedAt = new Map(); // discordId -> ms
router.post("/push/test", async (req, res, next) => {
  try {
    const me = String(req.user.discordId);
    if (Date.now() - (testedAt.get(me) || 0) < 5000) return res.status(429).json({ error: "One moment, then try again" });
    testedAt.set(me, Date.now());
    if (!(await sendTestPush(prisma, me, req.body?.endpoint))) {
      return res.status(502).json({ error: "The test could not be sent. Switch notifications off and on again" });
    }
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

export default router;
