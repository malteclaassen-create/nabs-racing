// Which current roster rows nobody has logged in as yet: what the Members tab
// offers to link a login to.
//
// Rows are per season, and several series run at once, so one person has a row
// in each. Asking every row on its own whether a login carries its id gets two
// things wrong, because a login only ever sits on ONE of a person's rows: the
// others looked like drivers who had never logged in, and a person without a
// login was listed once per series. So the question is asked per person, and
// each row says whose it is (`personKey`) for the page to group by.
import { personKey } from "./onePerPerson.js";

// `drivers` = every driver row { id, seasonId, discordUserId, name },
// `activeIds` = Set of running season ids, `knownIds` = Set of the Discord ids
// that have logged in, `byDriver` = Map<driverId, personId> (lib/persons.js).
//
// An id no login carries was typed in by an admin and may be a typo, so such a
// row still counts as unclaimed: linking it replaces the wrong id.
export function unclaimedDrivers({ drivers, activeIds, knownIds, byDriver }) {
  const claimed = new Set(
    drivers
      .filter((d) => d.discordUserId && knownIds.has(String(d.discordUserId)))
      .map((d) => personKey(d.id, byDriver))
  );
  return drivers
    .filter((d) => activeIds.has(d.seasonId))
    .map((driver) => ({ driver, personKey: personKey(driver.id, byDriver) }))
    .filter((x) => !claimed.has(x.personKey))
    .sort((a, b) => a.driver.name.localeCompare(b.driver.name));
}
