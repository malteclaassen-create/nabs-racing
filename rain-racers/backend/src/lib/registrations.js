import { isSteamId } from "./entryList.js";

// A member registers as a driver: name, number, country, Steam id and the
// series they want to race in. Nothing counts until an admin confirms it,
// because anyone can type any Steam id. Confirming links the account to the
// driver and puts them on the season's entry list; the registration is then
// done and goes away.
const fail = (status, message) => Object.assign(new Error(message), { status });

// "7656119..." or the address of a profile that carries it. Null for anything
// else (a custom address like /id/name does not say the id).
export function parseSteamId(v) {
  const text = String(v ?? "").trim();
  const id = /^(?:https?:\/\/)?(?:www\.)?steamcommunity\.com\/profiles\/(\d{17})\/?(?:[?#].*)?$/i.exec(text)?.[1] ?? text;
  return isSteamId(id) ? id : null;
}

export function cleanRegistration(body) {
  const b = body || {};
  // eslint-disable-next-line no-control-regex
  const name = String(b.name ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 40) throw fail(400, "Enter your driver name (2 to 40 characters).");
  let number = null;
  if (b.number != null && String(b.number).trim() !== "") {
    if (!/^\d{1,3}$/.test(String(b.number).trim())) throw fail(400, "The number goes from 0 to 999.");
    number = Number(b.number);
  }
  const country = String(b.country ?? "").trim().toUpperCase() || null;
  if (country && !/^[A-Z]{2}$/.test(country)) throw fail(400, "Pick your country from the list.");
  const steamGuid = parseSteamId(b.steamId);
  if (!steamGuid) throw fail(400, "That is not a Steam id. It has 17 digits and starts with 7656119.");
  return { name, number, country, steamGuid };
}

// A member needs the form while they have no driver, or one without a Steam id.
export const canRegister = (user) => !user.driver || !isSteamId(user.driver.steamGuid);

const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

// The known drivers a registration may belong to: their own already linked
// one, the one with the Steam id, or ones of the same name nobody has.
export function matchesFor(reg, drivers) {
  const own = drivers.find((d) => d.userId === reg.userId);
  if (own) return [{ driver: own, by: "account" }];
  const steam = drivers.find((d) => d.steamGuid === reg.steamGuid);
  if (steam) return [{ driver: steam, by: "steam" }];
  return drivers.filter((d) => !d.userId && !isSteamId(d.steamGuid) && sameName(d.name, reg.name)).map((driver) => ({ driver, by: "name" }));
}

// What confirming does: { driverId, data } to change a known driver, or
// { driverId: null, data } to create one. Throws where it would take a driver
// or a Steam id away from someone. What the league already has on a driver
// stays; only what is missing is filled in.
export function planApproval(reg, drivers, driverId = null) {
  const match = matchesFor(reg, drivers)[0];
  const forced = match && match.by !== "name" ? match.driver : null;
  const target = forced || (driverId ? drivers.find((d) => d.id === driverId) : null);
  if (driverId && !target) throw fail(404, "Driver not found.");
  if (forced && driverId && driverId !== forced.id) throw fail(409, `This belongs to ${forced.name}: same ${match.by === "steam" ? "Steam id" : "account"}.`);
  const holder = drivers.find((d) => d.steamGuid === reg.steamGuid);
  if (holder && holder.id !== target?.id) throw fail(409, `${holder.name} already has this Steam id.`);
  if (!target) {
    return { driverId: null, data: { name: reg.name, number: reg.number, country: reg.country, steamGuid: reg.steamGuid, userId: reg.userId } };
  }
  if (target.userId && target.userId !== reg.userId) throw fail(409, `${target.name} is already linked to another Discord account.`);
  if (isSteamId(target.steamGuid) && target.steamGuid !== reg.steamGuid) throw fail(409, `${target.name} has another Steam id. Change it under Drivers first if the new one is right.`);
  return {
    driverId: target.id,
    data: { userId: reg.userId, steamGuid: reg.steamGuid, number: target.number ?? reg.number, country: target.country ?? reg.country },
  };
}
