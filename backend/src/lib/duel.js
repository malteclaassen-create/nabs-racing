// ---------------------------------------------------------------------------
// The quiz duel of One in a Nabsillion: the rules, without a database. Two
// members get the same five questions, whenever each of them has time, and the
// rarer answers win. The questions, their time and what an answer is worth are
// the daily game's (lib/billion.js); a side's rounds are kept in its form:
// { key, at, wrong } while a question is open, then { key, id, points } or
// { key, missed: true }.
// ---------------------------------------------------------------------------
import { ANSWER_MS, LATE_MS, drawQuestions } from "./billion.js";

export const DUEL_QUESTIONS = 5;
const DAY_MS = 86_400_000;
// How long a named challenge waits, and how long both have once it is accepted.
export const PLAY_MS = 3 * DAY_MS;
export const OFFER_MS = 7 * DAY_MS;

export const otherSide = (side) => (side === "by" ? "to" : "by");
export const scoreOf = (rounds) => rounds.reduce((sum, r) => sum + (r.points || 0), 0);

// Is a question open and still in its time?
export const isAsking = (rounds, now) => !!rounds.at(-1)?.at && now - rounds.at(-1).at <= ANSWER_MS + LATE_MS;
export const isFinished = (rounds, now) => rounds.length >= DUEL_QUESTIONS && !isAsking(rounds, now);

// Five keys, never one of `avoid`, and one of `used` only when there is nothing
// else. A mixed duel takes turns between the league and Formula 1.
export function pickQuestions(bank, { avoid = [], used = [], mixed = false }, pick) {
  const no = new Set(avoid);
  const free = [...bank].filter(([key]) => !no.has(key));
  const draw = (entries) => drawQuestions(new Map(entries), new Set(used), pick);
  if (!mixed) return draw(free).slice(0, DUEL_QUESTIONS);
  const f1 = ([key]) => key.startsWith("f1:");
  const sides = [draw(free.filter(f1)), draw(free.filter((e) => !f1(e)))];
  const first = pick(2);
  const out = [];
  for (let i = 0; out.length < DUEL_QUESTIONS && (sides[0].length || sides[1].length); i++) {
    const key = sides[(first + i) % 2].shift();
    if (key) out.push(key);
  }
  return out;
}

// Until when a duel can be played once it is accepted. Who was asked by name
// has the time of the challenge; only when the other one has not played either
// do both get the full three days from now.
export const endAfterAccept = (duel, now) =>
  duel.toId && isFinished(duel.byRounds, now) ? duel.endsAt : now + PLAY_MS;

// The duel as it stands now: the same object when nothing changed, a finished
// one when both are through or the time is up, null when it is over without
// having taken place. A question nobody answered in time counts nothing.
export function settleDuel(duel, now) {
  if (duel.status === "done") return duel;
  const { byRounds, toRounds } = duel;
  const both = duel.status === "active" && isFinished(byRounds, now) && isFinished(toRounds, now);
  if (!both) {
    // Somebody in the middle of a question may finish it.
    if (now <= duel.endsAt || isAsking(byRounds, now) || isAsking(toRounds, now)) return duel;
    if (duel.status === "open" || (!byRounds.length && !toRounds.length)) return null;
  }
  const by = scoreOf(byRounds);
  const to = scoreOf(toRounds);
  return { ...duel, status: "done", result: by === to ? "draw" : by > to ? "by" : "to" };
}
