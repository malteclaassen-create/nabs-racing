// ---------------------------------------------------------------------------
// Lights Out live (/games?play=lights&view=live): the rules, without a room or
// a clock. Everybody gets the same start. The reaction is measured in the
// browser from the moment the lights go out there, so a slow connection costs
// nothing; here it is only checked that the time can be true.
//
// `now` is always the server's time. Players go by their place in the room.
// ---------------------------------------------------------------------------
import { HOLD_MS, JUMP_MS, LIGHTS_MS } from "./skillGames.js";

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;
export const ROUNDS = 5;
export const LEAD_MS = 2500; // from sending a start to its first second
export const PRESS_MS = 4000; // for a press, and for it to get here
export const RESULT_MS = 5500;
const POINTS = [5, 3, 2, 1];
// What clocks and timers may be off by, as in the daily game.
const SLACK_MS = 100;

const fail = (status, message) => Object.assign(new Error(message), { status });

// `random(min, max)`: a whole number, both ends included.
export function beginLights(count, now, random) {
  const g = { phase: null, n: 0, count, rounds: [], points: Array(count).fill(0) };
  nextRound(g, now, random);
  return g;
}

function nextRound(g, now, random) {
  g.phase = "lit";
  g.n += 1;
  g.times = Array(g.count).fill(undefined); // undefined: nothing yet, null: a jump start
  g.startAt = now + LEAD_MS;
  g.hold = random(HOLD_MS[0], HOLD_MS[1]);
  g.outAt = g.startAt + LIGHTS_MS + g.hold;
  g.endsAt = g.outAt + PRESS_MS;
}

// The points of one round. The same time gets the same points.
export function roundPoints(times) {
  return times.map((ms) => (ms == null ? 0 : POINTS[times.filter((o) => o != null && o < ms).length] ?? 0));
}

// A press in round `n`: a time, or null for a jump start. Says what it counts as.
export function press(g, i, n, raw, now) {
  if (g.phase !== "lit" || n !== g.n) throw fail(409, "That round is over already.");
  // The second of two taps, or an answer that was sent again.
  if (g.times[i] !== undefined) return g.times[i];
  if (raw !== null && !(Number.isFinite(raw) && raw >= 0)) throw fail(400, "That is not a time.");
  const ms = raw === null || raw < JUMP_MS ? null : Math.round(raw);
  if (ms !== null && now < g.outAt + ms - SLACK_MS) throw fail(400, "That was quicker than the lights.");
  g.times[i] = ms;
  return ms;
}

export const allPressed = (g, here) => g.phase === "lit" && here.every((i) => g.times[i] !== undefined);

// On to what comes next. `left`: how many players are still in it.
export function advanceLights(g, left, now, random) {
  if (g.phase === "lit") {
    const points = roundPoints(g.times);
    g.rounds.push({ times: g.times, points });
    points.forEach((p, i) => (g.points[i] += p));
    g.phase = "result";
    g.endsAt = now + RESULT_MS;
  } else if (g.phase === "result") {
    if (g.n >= ROUNDS || left < MIN_PLAYERS) endLights(g);
    else nextRound(g, now, random);
  }
}

export function endLights(g) {
  g.phase = "over";
  g.endsAt = null;
}

export function bestTime(g, i) {
  const times = g.rounds.map((r) => r.times[i]).filter((ms) => ms != null);
  return times.length ? Math.min(...times) : null;
}

// The table: points, then the best time. `place` is shared when both are equal.
export function lightsTable(g) {
  const rows = g.points.map((points, i) => ({ i, points, best: bestTime(g, i) }));
  const before = (a, b) => b.points - a.points || (a.best ?? Infinity) - (b.best ?? Infinity) || 0;
  rows.sort(before);
  rows.forEach((r, k) => (r.place = k && before(rows[k - 1], r) === 0 ? rows[k - 1].place : k + 1));
  return rows;
}
