// ---------------------------------------------------------------------------
// Graphics: the people who make the league's pictures. They can open the result
// and standings posters from Admin -> Content and download them, and that is
// all: nothing they do there is saved for the league, and there is no Discord
// posting, results or settings.
//
// Stored like the stewards (lib/stewards.js): a Setting with a JSON array of
// Discord ids, cached briefly. Admins count without being listed.
// ---------------------------------------------------------------------------
import { isDiscordAdmin } from "./adminUsers.js";

const KEY = "graphics_discord_ids";
const CACHE_MS = 30_000;

let cache = { set: null, at: 0 };

export function invalidateGraphicsCache() {
  cache = { set: null, at: 0 };
}

async function readIds(prisma) {
  const row = await prisma.setting.findUnique({ where: { key: KEY } });
  const arr = row?.value ? JSON.parse(row.value) : [];
  return new Set(Array.isArray(arr) ? arr.map(String) : []);
}

export async function getGraphicsIds(prisma) {
  if (!cache.set || Date.now() - cache.at > CACHE_MS) {
    cache = { set: await readIds(prisma).catch(() => new Set()), at: Date.now() };
  }
  return cache.set;
}

// Listed, or an admin.
export async function isGraphics(prisma, discordId) {
  if (!discordId) return false;
  if ((await getGraphicsIds(prisma)).has(String(discordId))) return true;
  return isDiscordAdmin(prisma, discordId).catch(() => false);
}

export async function setGraphics(prisma, discordId, on) {
  // Read fresh, and let a failed read fail the save: writing from an empty
  // fallback would take the role away from everybody else.
  const ids = await readIds(prisma);
  if (on) ids.add(String(discordId));
  else ids.delete(String(discordId));
  const value = JSON.stringify([...ids]);
  await prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
  invalidateGraphicsCache();
  return [...ids];
}
