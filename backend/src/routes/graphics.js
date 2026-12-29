// What the poster pages read, for members with the graphics role
// (lib/graphicsRole.js). Read only on purpose: every change to the artwork or
// the framing stays behind the admin routes.
import { Router } from "express";
import prisma from "../lib/prisma.js";
import { optionalUser, isAdminRequest } from "../middleware/auth.js";
import { isGraphics } from "../lib/graphicsRole.js";
import { readTeamArt, readCarFraming } from "../lib/teamArt.js";

const router = Router();

async function allowed(req) {
  if (isAdminRequest(req)) return true;
  return !!req.user?.discordId && (await isGraphics(prisma, req.user.discordId));
}

// Does this viewer get the graphics page? Never an error.
router.get("/me", optionalUser, async (req, res) => {
  res.json({ allowed: await allowed(req).catch(() => false) });
});

router.use(optionalUser, async (req, res, next) => {
  try {
    if (await allowed(req)) return next();
    res.status(403).json({ error: "This is for the people who make the league's graphics" });
  } catch (e) {
    next(e);
  }
});

router.get("/team-art", async (req, res, next) => {
  try {
    res.json(await readTeamArt(prisma));
  } catch (e) {
    next(e);
  }
});

router.get("/poster-framing", async (req, res, next) => {
  try {
    res.json(await readCarFraming(prisma));
  } catch (e) {
    next(e);
  }
});

export default router;
