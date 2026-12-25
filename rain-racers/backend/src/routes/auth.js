import { Router } from "express";
import { randomBytes, timingSafeEqual, createHash } from "node:crypto";
import prisma from "../db.js";
import { ADMIN_PIN, ADMIN_PIN_IS_PLACEHOLDER, DISCORD, DISCORD_ENABLED, IS_PROD } from "../config.js";
import { readCookies, signIn, signInAdmin, signOut, requireUser } from "../auth.js";
import { canRegister } from "../lib/registrations.js";
import { readPrefs, cleanPrefs } from "../lib/memberPrefs.js";

const router = Router();

// Wrong PINs per address. Five tries, then a quarter of an hour's wait.
const failures = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_TRIES = 5;

function sameText(a, b) {
  // Hashing first gives both sides the same length, which timingSafeEqual needs.
  const ha = createHash("sha256").update(String(a)).digest();
  const hb = createHash("sha256").update(String(b)).digest();
  return timingSafeEqual(ha, hb);
}

router.post("/auth/admin", (req, res) => {
  const ip = req.ip;
  const now = Date.now();
  const f = failures.get(ip);
  if (f && now - f.first < WINDOW_MS && f.count >= MAX_TRIES) {
    return res.status(429).json({ error: "Too many wrong PINs. Try again in 15 minutes." });
  }
  if (!ADMIN_PIN || !sameText(req.body?.pin ?? "", ADMIN_PIN)) {
    const entry = f && now - f.first < WINDOW_MS ? f : { first: now, count: 0 };
    entry.count++;
    failures.set(ip, entry);
    const error = ADMIN_PIN
      ? "Wrong PIN."
      : ADMIN_PIN_IS_PLACEHOLDER
        ? "ADMIN_PIN on the server still has the < > of the example around it. Set it to the PIN alone, e.g. 1234."
        : "No ADMIN_PIN is set on the server.";
    return res.status(401).json({ error });
  }
  failures.delete(ip);
  signInAdmin(res);
  res.json({ ok: true });
});

router.post("/auth/logout", (_req, res) => {
  signOut(res);
  res.json({ ok: true });
});

router.get("/me", async (req, res) => {
  const u = req.user;
  const registration = u && canRegister(u) ? await prisma.registration.findUnique({ where: { userId: u.id }, select: { status: true } }).catch(() => null) : null;
  res.json({
    user: u
      ? {
          id: u.id,
          name: u.name,
          avatar: u.avatar,
          driver: u.driver ? { id: u.driver.id, name: u.driver.name } : null,
          // whether the registration form is for them, and where theirs stands
          canRegister: canRegister(u),
          registration: registration?.status ?? null,
          prefs: readPrefs(u.prefs),
        }
      : null,
    isAdmin: req.isAdmin,
    discordEnabled: DISCORD_ENABLED,
  });
});

// The member's own settings (the menu under their name). null goes back to
// the site's default.
router.put("/me/prefs", requireUser, async (req, res) => {
  const { prefs, error } = cleanPrefs(req.body);
  if (error) return res.status(400).json({ error });
  try {
    if (prefs.homeSeries && !(await prisma.series.findFirst({ where: { slug: prefs.homeSeries, ...(req.isAdmin ? {} : { draft: false }) } }))) {
      return res.status(400).json({ error: "Unknown series." });
    }
    const next = { ...readPrefs(req.user.prefs), ...prefs };
    await prisma.user.update({ where: { id: req.user.id }, data: { prefs: JSON.stringify(next) } });
    res.json(next);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Something went wrong." });
  }
});

// ---- Discord login ---------------------------------------------------------
// Standard OAuth code flow with the "identify" scope only: we learn the id,
// the name and the avatar, nothing else. A random state in a short-lived
// cookie ties the answer to the browser that asked.

// The page to come back to: a path of this site, nothing else.
const nextPage = (v) => (typeof v === "string" && /^\/[a-z0-9][a-z0-9/_-]{0,100}$/i.test(v) ? v : "/");

router.get("/auth/discord", (req, res) => {
  if (!DISCORD_ENABLED) return res.status(503).send("Discord login is not set up on this server.");
  const state = randomBytes(16).toString("hex");
  res.cookie("rr_oauth", state, { httpOnly: true, sameSite: "lax", secure: IS_PROD, maxAge: 10 * 60 * 1000, path: "/" });
  res.cookie("rr_next", nextPage(req.query.next), { httpOnly: true, sameSite: "lax", secure: IS_PROD, maxAge: 10 * 60 * 1000, path: "/" });
  const url = new URL("https://discord.com/oauth2/authorize");
  url.search = new URLSearchParams({
    client_id: DISCORD.clientId,
    redirect_uri: DISCORD.redirectUri,
    response_type: "code",
    scope: "identify",
    state,
    prompt: "none",
  }).toString();
  res.redirect(url.toString());
});

router.get("/auth/discord/callback", async (req, res) => {
  const { code, state } = req.query;
  const { rr_oauth: expected, rr_next: next } = readCookies(req);
  res.clearCookie("rr_next", { path: "/" });
  res.clearCookie("rr_oauth", { path: "/" });
  if (!code || !state || !expected || state !== expected) return res.redirect("/?login=failed");

  try {
    const tokenRes = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: DISCORD.clientId,
        client_secret: DISCORD.clientSecret,
        grant_type: "authorization_code",
        code: String(code),
        redirect_uri: DISCORD.redirectUri,
      }),
    });
    if (!tokenRes.ok) throw new Error(`token ${tokenRes.status}`);
    const { access_token } = await tokenRes.json();

    const meRes = await fetch("https://discord.com/api/users/@me", {
      headers: { Authorization: `Bearer ${access_token}` },
    });
    if (!meRes.ok) throw new Error(`users/@me ${meRes.status}`);
    const me = await meRes.json();

    const name = me.global_name || me.username || "Driver";
    const avatar = me.avatar ? `https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.png?size=128` : null;
    const user = await prisma.user.upsert({
      where: { discordId: me.id },
      create: { discordId: me.id, name, avatar },
      update: { name, avatar },
    });
    signIn(res, user);
    res.redirect(nextPage(next));
  } catch (err) {
    console.error("Discord login failed:", err.message);
    res.redirect("/?login=failed");
  }
});

export default router;
