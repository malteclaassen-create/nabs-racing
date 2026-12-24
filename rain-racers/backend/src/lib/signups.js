// When the sign-ups of a round close: `hours` before its start (a league
// setting), so the answers stand once the entry list is on the server. After
// that only an admin changes them. A round moved to later opens again.
export const SIGNUP_STATUSES = ["in", "maybe", "out"];
export const signupClosesAt = (race, hours) => new Date(new Date(race.startsAt).getTime() - hours * 3600 * 1000);
export const signupClosed = (race, hours, now = Date.now()) => now >= signupClosesAt(race, hours).getTime();
