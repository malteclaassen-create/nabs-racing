import { Router } from "express";
import prisma from "../db.js";
import { requireUser, requireAdmin } from "../auth.js";
import { cleanRegistration, canRegister, matchesFor, planApproval } from "../lib/registrations.js";

// Registering as a driver (see lib/registrations.js). The Steam id only goes
// to the member who typed it and to the admins.
const router = Router();
const fail = (status, message) => Object.assign(new Error(message), { status });
const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err.code === "P2025") return res.status(404).json({ error: "Not found." });
    if (err.code === "P2002") return res.status(409).json({ error: "This was changed in the meantime. Reload the page." });
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ error: err.status ? err.message : "Something went wrong." });
  }
};
const own = (r) =>
  r ? { name: r.name, number: r.number, country: r.country, steamId: r.steamGuid, seasonId: r.seasonId, status: r.status, reviewNote: r.reviewNote } : null;

// The current seasons of the running series, to pick from.
const openSeasons = async () =>
  (await prisma.season.findMany({ where: { isCurrent: true, series: { archived: false, draft: false } }, include: { series: true }, orderBy: [{ series: { order: "asc" } }, { id: "asc" }] })).map((s) => ({
    id: s.id,
    name: s.name,
    series: s.series.name,
  }));

router.get("/registration", requireUser, wrap(async (req, res) => {
  const [mine, seasons] = await Promise.all([prisma.registration.findUnique({ where: { userId: req.user.id } }), openSeasons()]);
  res.json({ registration: own(mine), seasons, canRegister: canRegister(req.user) });
}));

// Send it in, or change it while it waits (or after it came back).
router.put("/registration", requireUser, wrap(async (req, res) => {
  if (!canRegister(req.user)) throw fail(409, "You are registered already.");
  const data = cleanRegistration(req.body);
  const seasonId = Number(req.body?.seasonId) || null;
  if (seasonId && !(await openSeasons()).some((s) => s.id === seasonId)) throw fail(400, "Pick a season that still runs.");
  const row = { ...data, seasonId, status: "PENDING", reviewNote: null };
  res.json(own(await prisma.registration.upsert({ where: { userId: req.user.id }, create: { ...row, userId: req.user.id }, update: row })));
}));

router.delete("/registration", requireUser, wrap(async (req, res) => {
  await prisma.registration.deleteMany({ where: { userId: req.user.id } });
  res.json({ ok: true });
}));

// ---- Admin -----------------------------------------------------------------

router.get("/admin/registrations", requireAdmin, wrap(async (_req, res) => {
  const [list, drivers, entries] = await Promise.all([
    prisma.registration.findMany({ where: { status: "PENDING" }, include: { user: true, season: { include: { series: true } } }, orderBy: { createdAt: "asc" } }),
    prisma.driver.findMany(),
    prisma.entry.findMany({ include: { driver: true } }),
  ]);
  res.json(
    list.map((r) => {
      const matches = matchesFor(r, drivers).map(({ driver, by }) => ({ id: driver.id, name: driver.name, by }));
      const holder = r.number == null ? null : entries.find((e) => e.seasonId === r.seasonId && (e.number ?? e.driver.number) === r.number && !matches.some((m) => m.id === e.driverId));
      return {
        id: r.id,
        name: r.name,
        number: r.number,
        country: r.country,
        steamId: r.steamGuid,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        user: { name: r.user.name, avatar: r.user.avatar, discordId: r.user.discordId },
        season: r.season ? { id: r.season.id, name: r.season.name, series: r.season.series.name } : null,
        matches,
        numberTakenBy: holder?.driver.name ?? null,
      };
    }),
  );
}));

// Confirm: { driverId (null = a new driver), number, updatedAt }. updatedAt is
// what the admin saw: a registration changed since then is looked at again.
router.post("/admin/registrations/:id/approve", requireAdmin, wrap(async (req, res) => {
  const driver = await prisma.$transaction(async (tx) => {
    const reg = await tx.registration.findUnique({ where: { id: Number(req.params.id) || 0 } });
    if (!reg || reg.status !== "PENDING") throw fail(404, "This registration is not waiting any more.");
    if (reg.updatedAt.toISOString() !== req.body?.updatedAt) throw fail(409, "The member changed it in the meantime. Have another look.");
    if (req.body.number !== undefined) {
      const n = String(req.body.number ?? "").trim();
      if (n && !/^\d{1,3}$/.test(n)) throw fail(400, "The number goes from 0 to 999.");
      reg.number = n ? Number(n) : null;
    }
    const { driverId, data } = planApproval(reg, await tx.driver.findMany(), Number(req.body.driverId) || null);
    if (reg.seasonId && reg.number != null) {
      const entries = await tx.entry.findMany({ where: { seasonId: reg.seasonId }, include: { driver: true } });
      const holder = entries.find((e) => e.driverId !== driverId && (e.number ?? e.driver.number) === reg.number);
      if (holder) throw fail(409, `Number ${reg.number} is taken by ${holder.driver.name} in this season. Enter another one.`);
    }
    const saved = driverId ? await tx.driver.update({ where: { id: driverId }, data }) : await tx.driver.create({ data });
    if (reg.seasonId) {
      await tx.entry.upsert({
        where: { seasonId_driverId: { seasonId: reg.seasonId, driverId: saved.id } },
        create: { seasonId: reg.seasonId, driverId: saved.id, number: reg.number },
        update: {},
      });
    }
    await tx.registration.delete({ where: { id: reg.id } });
    return saved;
  });
  res.json({ id: driver.id, name: driver.name });
}));

router.post("/admin/registrations/:id/reject", requireAdmin, wrap(async (req, res) => {
  const note = String(req.body?.note ?? "").trim().slice(0, 300) || null;
  const { count } = await prisma.registration.updateMany({ where: { id: Number(req.params.id) || 0, status: "PENDING" }, data: { status: "REJECTED", reviewNote: note } });
  if (!count) throw fail(404, "This registration is not waiting any more.");
  res.json({ ok: true });
}));

export default router;
