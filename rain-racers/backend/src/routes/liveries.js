import { Router } from "express";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import prisma from "../db.js";
import { requireUser, requireAdmin } from "../auth.js";
import { UPLOAD_DIR } from "../config.js";
import { teamAt } from "../lib/stats.js";
import { resolveSeason } from "../lib/seasonData.js";

// Liveries: a driver sends in their skin for a season (the skin folder as an
// archive and a picture of the car), the admin checks it and approves or
// rejects it. Approved ones show in the series' livery gallery. The archive
// is only ever handed to the admin (it goes onto the server / into the
// league's skin pack), never served to the public.

const router = Router();

const LIVERY_DIR = path.join(UPLOAD_DIR, "liveries");
const IMAGES_DIR = path.join(UPLOAD_DIR, "images");
fs.mkdirSync(LIVERY_DIR, { recursive: true });
fs.mkdirSync(IMAGES_DIR, { recursive: true });

export const ARCHIVE_EXT = [".zip", ".7z", ".rar"];
export const IMAGE_EXT = [".png", ".jpg", ".jpeg", ".webp"];
export const MAX_ARCHIVE_MB = 60;
export const MAX_PREVIEW_MB = 3;
export const STATUSES = ["PENDING", "APPROVED", "REJECTED"];

const safeExt = (name) => (path.extname(name || "").toLowerCase().match(/^\.[a-z0-9]{1,8}$/) || [""])[0];
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, file, cb) => cb(null, file.fieldname === "preview" ? IMAGES_DIR : LIVERY_DIR),
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${randomBytes(6).toString("hex")}${safeExt(file.originalname)}`),
  }),
  limits: { fileSize: MAX_ARCHIVE_MB * 1024 * 1024, files: 2 },
  fileFilter: (_req, file, cb) => {
    const ext = safeExt(file.originalname);
    if (file.fieldname === "file") return cb(null, ARCHIVE_EXT.includes(ext));
    if (file.fieldname === "preview") return cb(null, IMAGE_EXT.includes(ext));
    cb(null, false);
  },
}).fields([
  { name: "file", maxCount: 1 },
  { name: "preview", maxCount: 1 },
]);

// multer's errors (too big) as a readable answer
const receive = (req, res, next) =>
  upload(req, res, (err) => {
    if (!err) return next();
    const message = err.code === "LIMIT_FILE_SIZE" ? `That file is too big (at most ${MAX_ARCHIVE_MB} MB).` : err.message;
    res.status(400).json({ error: message });
  });

const text = (v, max = 200) => (v == null ? "" : String(v).trim().slice(0, max));
const optText = (v, max = 200) => text(v, max) || null;
const removeFile = (dir, name) => name && fs.rm(path.join(dir, name), { force: true }, () => {});
const removePreview = (url) => {
  const m = /^\/api\/uploads\/images\/([\w.-]+)$/.exec(url || "");
  if (m) removeFile(IMAGES_DIR, m[1]);
};
const removeLiveryFiles = (l) => {
  removeFile(LIVERY_DIR, l.fileName);
  removePreview(l.previewUrl);
};

const teamOut = (t) => (t ? { id: t.id, name: t.name, color: t.color } : null);
const driverOut = (d) => ({ id: d.id, name: d.name, number: d.number, country: d.country });

// The team each driver drives for now (their latest move) in a season.
async function currentTeams(seasonId) {
  const [entries, transfers, teams] = await Promise.all([
    prisma.entry.findMany({ where: { seasonId } }),
    prisma.transfer.findMany({ where: { seasonId } }),
    prisma.team.findMany(),
  ]);
  const byId = new Map(teams.map((t) => [t.id, t]));
  const out = new Map();
  for (const entry of entries) {
    const teamId = teamAt({ entry, transfers: transfers.filter((t) => t.driverId === entry.driverId) }, 999);
    out.set(entry.driverId, byId.get(teamId) || null);
  }
  return out;
}

const liveryOut = (l, team, { own = false, admin = false } = {}) => ({
  id: l.id,
  seasonId: l.seasonId,
  driver: driverOut(l.driver),
  team: teamOut(team),
  previewUrl: l.previewUrl,
  car: l.car,
  note: l.note,
  updatedAt: l.updatedAt,
  ...(own || admin ? { status: l.status, reviewNote: l.reviewNote, originalName: l.originalName, sizeBytes: l.sizeBytes } : {}),
  ...(admin ? { submittedBy: l.user ? { id: l.user.id, name: l.user.name } : null, createdAt: l.createdAt } : {}),
});

function wrap(fn) {
  return async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err.code === "P2025") return res.status(404).json({ error: "Not found." });
      if (!err.status) console.error(err);
      res.status(err.status || 500).json({ error: err.status ? err.message : "Something went wrong." });
    }
  };
}
const fail = (status, message) => Object.assign(new Error(message), { status });

// ---- Public ----------------------------------------------------------------

// The approved liveries of a season, and the signed-in driver's own one
// (whatever its status) so they can see where it stands.
router.get("/liveries", wrap(async (req, res) => {
  const season = await resolveSeason(req.query, { drafts: req.isAdmin });
  if (!season) return res.json({ season: null, liveries: [], mine: null, canSubmit: false, linked: false });
  const seasonId = season.id;
  const teams = await currentTeams(seasonId);
  const approved = await prisma.livery.findMany({
    where: { seasonId, status: "APPROVED" },
    include: { driver: true },
    orderBy: { updatedAt: "desc" },
  });
  const driverId = req.user?.driver?.id;
  const mine = driverId
    ? await prisma.livery.findUnique({ where: { seasonId_driverId: { seasonId, driverId } }, include: { driver: true } })
    : null;
  res.json({
    season: { id: season.id, name: season.name },
    liveries: approved
      .map((l) => liveryOut(l, teams.get(l.driverId)))
      .sort((a, b) => (a.team?.name || "~").localeCompare(b.team?.name || "~") || a.driver.name.localeCompare(b.driver.name)),
    mine: mine ? liveryOut(mine, teams.get(mine.driverId), { own: true }) : null,
    // a member can send one in once their account belongs to a driver; only
    // for a season that still runs (not an archived series)
    canSubmit: !!driverId && !season.series.archived,
    linked: !!driverId,
    limits: { archiveMb: MAX_ARCHIVE_MB, previewMb: MAX_PREVIEW_MB, archive: ARCHIVE_EXT, image: IMAGE_EXT },
  });
}));

// Send in (or replace) the signed-in driver's livery for a season.
router.post("/liveries", requireUser, receive, wrap(async (req, res) => {
  const file = req.files?.file?.[0];
  const preview = req.files?.preview?.[0];
  const cleanUp = () => {
    if (file) removeFile(LIVERY_DIR, file.filename);
    if (preview) removeFile(IMAGES_DIR, preview.filename);
  };
  try {
    const driverId = req.user.driver?.id;
    if (!driverId) throw fail(403, "Your Discord account isn't linked to a driver yet. Ask an admin to link it.");
    const seasonId = Number(req.body?.seasonId) || 0;
    const season = await prisma.season.findUnique({ where: { id: seasonId }, include: { series: true } });
    if (!season || season.series.archived || (season.series.draft && !req.isAdmin)) throw fail(400, "Pick a season that still runs.");
    if (!file) throw fail(400, `Add the livery as ${ARCHIVE_EXT.join(", ")} (the skin folder, packed).`);
    if (!preview) throw fail(400, `Add a picture of the car (${IMAGE_EXT.join(", ")}).`);
    if (preview.size > MAX_PREVIEW_MB * 1024 * 1024) throw fail(400, `The picture is too big (at most ${MAX_PREVIEW_MB} MB).`);

    const before = await prisma.livery.findUnique({ where: { seasonId_driverId: { seasonId, driverId } } });
    const data = {
      userId: req.user.id,
      fileName: file.filename,
      originalName: text(file.originalname, 120) || "livery.zip",
      sizeBytes: file.size,
      previewUrl: `/api/uploads/images/${preview.filename}`,
      car: optText(req.body?.car, 80),
      note: optText(req.body?.note, 500),
      status: "PENDING",
      reviewNote: null,
    };
    const livery = await prisma.livery.upsert({
      where: { seasonId_driverId: { seasonId, driverId } },
      create: { seasonId, driverId, ...data },
      update: data,
      include: { driver: true },
    });
    if (before) removeLiveryFiles(before);
    const teams = await currentTeams(seasonId);
    res.json(liveryOut(livery, teams.get(driverId), { own: true }));
  } catch (err) {
    cleanUp();
    throw err;
  }
}));

// Take one's own livery back.
router.delete("/liveries/:id", requireUser, wrap(async (req, res) => {
  const livery = await prisma.livery.findUnique({ where: { id: Number(req.params.id) || 0 } });
  if (!livery || livery.driverId !== req.user.driver?.id) throw fail(404, "Not found.");
  await prisma.livery.delete({ where: { id: livery.id } });
  removeLiveryFiles(livery);
  res.json({ ok: true });
}));

// ---- Admin -----------------------------------------------------------------

router.get("/admin/liveries", requireAdmin, wrap(async (req, res) => {
  const seasonId = Number(req.query.season) || 0;
  if (!seasonId) return res.json([]);
  const teams = await currentTeams(seasonId);
  const list = await prisma.livery.findMany({
    where: { seasonId },
    include: { driver: true, user: true },
    orderBy: { updatedAt: "desc" },
  });
  // waiting ones first
  const rank = { PENDING: 0, REJECTED: 1, APPROVED: 2 };
  list.sort((a, b) => rank[a.status] - rank[b.status]);
  res.json(list.map((l) => liveryOut(l, teams.get(l.driverId), { admin: true })));
}));

router.put("/admin/liveries/:id", requireAdmin, wrap(async (req, res) => {
  const data = {};
  if (req.body?.status !== undefined) {
    if (!STATUSES.includes(req.body.status)) throw fail(400, "Unknown status.");
    data.status = req.body.status;
  }
  if (req.body?.reviewNote !== undefined) data.reviewNote = optText(req.body.reviewNote, 500);
  const livery = await prisma.livery.update({ where: { id: Number(req.params.id) || 0 }, data, include: { driver: true, user: true } });
  const teams = await currentTeams(livery.seasonId);
  res.json(liveryOut(livery, teams.get(livery.driverId), { admin: true }));
}));

router.delete("/admin/liveries/:id", requireAdmin, wrap(async (req, res) => {
  const livery = await prisma.livery.delete({ where: { id: Number(req.params.id) || 0 } });
  removeLiveryFiles(livery);
  res.json({ ok: true });
}));

// The archive, as a download named after the driver.
router.get("/admin/liveries/:id/file", requireAdmin, wrap(async (req, res) => {
  const livery = await prisma.livery.findUnique({ where: { id: Number(req.params.id) || 0 }, include: { driver: true } });
  if (!livery) throw fail(404, "Not found.");
  const ext = path.extname(livery.fileName);
  const base = `${livery.driver.name} livery`.replace(/[^\w .()-]+/g, "").trim() || "livery";
  res.download(path.join(LIVERY_DIR, livery.fileName), base + ext);
}));

export default router;
