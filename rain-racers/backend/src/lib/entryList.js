// The race server's entry_list.ini for a round: one [CAR_n] block per driver,
// from the season's entry list and the round's sign-ups, with the success
// ballast filled in.
//
//   mode "yes"   only who signed up with yes
//   mode "open"  also the season's drivers who have not answered or said maybe
//
// When there are more drivers than places, the season's drivers who said yes
// go first, then the ones who did not say yes, then guests (members with a
// driver who are not on the entry list). Within a group the earlier answer
// goes first. The rest wait.
export const ENTRY_LIST_MODES = ["yes", "open"];

// A value on one line of an ini file. ";" starts a comment and brackets a
// block, so a driver's name must not carry them (nor a line break).
export const iniValue = (v) =>
  String(v ?? "")
    .replace(/[\u0000-\u001f\u007f;[\]=]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export const isSteamId = (v) => /^7656119\d{10}$/.test(String(v ?? "").trim());

// "red_1, blue_2" -> ["red_1", "blue_2"]
export const skinList = (v) => String(v ?? "").split(/[,\n]/).map(iniValue).filter(Boolean);

// season/race: acCar, acSkins (and season.acSlots). entries: [{ driverId,
// driver, number, acSkin }]. signups: [{ status, updatedAt, user: { name,
// driver } }]. teamOf(driverId) = team name or null. ballast = ballastFor().
export function buildEntryList({ season, race, entries, signups, ballast, teamOf = () => null, mode = "yes" }) {
  const car = iniValue(race.acCar || season.acCar);
  // skins belong to a car: a round with a car of its own takes neither the
  // season's skins nor the drivers' own
  const ownCar = !!race.acCar && iniValue(race.acCar) !== iniValue(season.acCar);
  const pool = skinList(race.acSkins || (ownCar ? "" : season.acSkins));
  const slots = season.acSlots > 0 ? season.acSlots : null;

  const answers = new Map(signups.filter((s) => s.user.driver).map((s) => [s.user.driver.id, s]));
  const entered = new Set(entries.map((e) => e.driverId));
  const people = [];
  for (const e of entries) {
    const answer = answers.get(e.driverId);
    const yes = answer?.status === "in";
    if (!yes && (mode === "yes" || answer?.status === "out")) continue;
    people.push({ driver: e.driver, number: e.number ?? e.driver.number, skin: ownCar ? "" : iniValue(e.acSkin), rank: yes ? 0 : 1, answer, guest: false });
  }
  for (const [driverId, answer] of answers) {
    if (entered.has(driverId) || answer.status !== "in") continue;
    people.push({ driver: answer.user.driver, number: answer.user.driver.number, skin: "", rank: 2, answer, guest: true });
  }

  const missingSteamId = people.filter((p) => !isSteamId(p.driver.steamGuid));
  const ready = people.filter((p) => isSteamId(p.driver.steamGuid));
  const since = (p) => (p.answer ? new Date(p.answer.updatedAt).getTime() : Infinity);
  const byName = (a, b) => a.driver.name.localeCompare(b.driver.name);
  ready.sort((a, b) => a.rank - b.rank || (since(a) === since(b) ? 0 : since(a) - since(b)) || byName(a, b));
  const waiting = slots ? ready.slice(slots) : [];
  const going = slots ? ready.slice(0, slots) : ready;
  going.sort((a, b) => (a.number ?? Infinity) === (b.number ?? Infinity) ? byName(a, b) : (a.number ?? Infinity) - (b.number ?? Infinity));

  // the pool's skins that nobody has as their own first, then round again
  const taken = new Set(going.map((p) => p.skin).filter(Boolean));
  const unused = pool.filter((s) => !taken.has(s));
  const hand = unused.length ? unused : pool;
  const kg = new Map((ballast?.drivers || []).map((d) => [d.driver.id, d]));
  let n = 0;
  const cars = going.map((p) => ({
    driverId: p.driver.id,
    name: p.driver.name,
    number: p.number ?? null,
    team: teamOf(p.driver.id) || null,
    guid: String(p.driver.steamGuid).trim(),
    skin: p.skin || (hand.length ? hand[n++ % hand.length] : ""),
    ballast: kg.get(p.driver.id)?.kg ?? 0,
    restrictor: kg.get(p.driver.id)?.restrictor ?? 0,
    answer: p.answer?.status ?? null,
    guest: p.guest,
  }));

  const brief = (p) => ({ driverId: p.driver.id, name: p.driver.name });
  return {
    car: car || null,
    slots,
    cars,
    waiting: waiting.map(brief),
    missingSteamId: missingSteamId.map(brief),
    // said yes, but nobody knows which driver the account is
    unlinked: signups.filter((s) => s.status === "in" && !s.user.driver).map((s) => ({ name: s.user.name })),
    withoutSkin: cars.filter((c) => !c.skin).map((c) => ({ driverId: c.driverId, name: c.name })),
    // no file without a car: the server would not start with it
    ini: car && cars.length ? entryListIni(car, cars) : null,
  };
}

export function entryListIni(car, cars) {
  return (
    cars
      .map((c, i) =>
        [
          `[CAR_${i}]`,
          `MODEL=${car}`,
          `SKIN=${c.skin}`,
          "SPECTATOR_MODE=0",
          `DRIVERNAME=${iniValue(c.name)}`,
          `TEAM=${iniValue(c.team)}`,
          `GUID=${c.guid}`,
          `BALLAST=${c.ballast}`,
          `RESTRICTOR=${c.restrictor}`,
        ].join("\n"),
      )
      .join("\n\n") + "\n"
  );
}
