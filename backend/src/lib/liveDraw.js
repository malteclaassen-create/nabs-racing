// ---------------------------------------------------------------------------
// Draw and guess (/games?play=draw&view=live): the rules, without a room or a
// clock. One player draws a circuit from memory, the others watch the line grow
// and pick the circuit they think it is.
//
// `now` is always the server's time. Players go by their place in the room.
// ---------------------------------------------------------------------------
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;
export const CHOICES = 3;
export const PICK_MS = 15_000;
export const DRAW_MS = 60_000;
export const LATE_MS = 1500; // on top, for the way here
export const SHOW_MS = 9000;
export const TRIES = 5; // or somebody goes through the whole list
export const DRAWER_POINTS = 3;
export const PAD = 1000;
export const LINE_MAX = 1200; // points of a drawing
export const BATCH_MAX = 300; // ... and of one message
const BATCHES_MAX = 250; // messages for one drawing

const fail = (status, message) => Object.assign(new Error(message), { status });

// 10 points at once, 4 at the last second.
export function guessPoints(leftMs) {
  const share = Math.min(1, Math.max(0, leftMs / DRAW_MS));
  return 4 + Math.round(6 * share);
}

// `order`: the players as they draw. Two of them draw three times each, three or
// four twice.
export function beginDraw(order) {
  const times = order.length <= 2 ? 3 : order.length <= 4 ? 2 : 1;
  return {
    phase: null, turn: 0, order: Array(times).fill(order).flat(), drawer: null,
    points: order.map(() => 0), offered: new Set(), choices: [], track: null, line: [], cuts: [], guesses: [], gained: null, endsAt: null,
  };
}

// The next one to draw gets circuits to choose from. Only players who are `here`
// get a turn; without any, or with nobody to draw for, it is over. `left`: how
// many are still in the game.
export function nextTurn(g, here, left, circuits, now, random) {
  let drawer;
  do drawer = g.order[g.turn++];
  while (drawer !== undefined && !here.includes(drawer));
  if (drawer === undefined || left < 2) {
    g.turn = Math.min(g.turn, g.order.length);
    return endDraw(g);
  }
  // No circuit is offered twice, so a guess can go by what has been on.
  const pool = circuits.filter((id) => !g.offered.has(id));
  const from = pool.length >= CHOICES ? pool : [...circuits];
  const choices = [];
  while (choices.length < CHOICES && from.length) choices.push(from.splice(random(0, from.length - 1), 1)[0]);
  choices.forEach((id) => g.offered.add(id));
  Object.assign(g, { phase: "pick", drawer, choices, track: null, line: [], cuts: [], batches: 0, guesses: [], gained: null, endsAt: now + PICK_MS });
}

export function endDraw(g) {
  Object.assign(g, { phase: "over", drawer: null, choices: [], track: null, line: [], cuts: [], guesses: [], endsAt: null });
}

// The drawer has chosen, or their time to do it is up (`id` undefined).
export function chooseTrack(g, i, turn, id, now) {
  if (i !== g.drawer) throw fail(403, "It is not your turn to draw.");
  if (g.phase !== "pick" || turn !== g.turn) {
    if (turn === g.turn && id === g.track) return; // tapped twice
    throw fail(409, "That turn is over already.");
  }
  if (!g.choices.includes(id)) throw fail(400, "Pick one of the three circuits.");
  Object.assign(g, { phase: "draw", track: id, endsAt: now + DRAW_MS + LATE_MS });
}

// More of the line: from point number `from` on it goes on with `points`. What
// was there after it is gone, which is how a line is undone.
export function addLine(g, i, { turn, from, points }) {
  if (i !== g.drawer) throw fail(403, "It is not your turn to draw.");
  if (g.phase !== "draw" || turn !== g.turn) throw fail(409, "That turn is over already.");
  if (!Array.isArray(points) || points.length > BATCH_MAX || !Number.isInteger(from) || from < 0) throw fail(400, "That is not a line.");
  if (from > g.line.length) throw fail(409, "A piece of the line is missing.");
  if (from + points.length > LINE_MAX) throw fail(400, "The line is too long.");
  const clean = points.map((p) => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every((v) => Number.isFinite(v) && v >= 0 && v <= PAD)) throw fail(400, "That is not a line.");
    return p.map(Math.round);
  });
  if (++g.batches > BATCHES_MAX) throw fail(429, "That was too much for one drawing.");
  if (from < g.line.length) {
    g.line.length = from;
    g.cuts.push(from);
  }
  g.line.push(...clean);
}

// What somebody has not seen of the line yet, or null. They have `count` points
// from after `cuts` cuts, so only as many of them still hold as were never cut.
export function lineSince(g, turn, cuts, count) {
  const fresh = turn !== g.turn || !(cuts >= 0 && cuts <= g.cuts.length) || !(count >= 0);
  const from = fresh ? 0 : Math.min(count, ...g.cuts.slice(cuts), g.line.length);
  if (!fresh && cuts === g.cuts.length && from === g.line.length) return null;
  return { turn: g.turn, cuts: g.cuts.length, from, points: g.line.slice(from) };
}

const wrongOf = (g, i) => g.guesses.filter((x) => x.i === i && !x.right);
const gotIt = (g, i) => g.guesses.some((x) => x.i === i && x.right);

// A guess: { right, left }, `left` is how many more there are.
export function guessTrack(g, i, turn, id, now) {
  if (g.phase !== "draw" || turn !== g.turn) throw fail(409, "Too late, that drawing is over.");
  if (i === g.drawer) throw fail(403, "You are drawing this one.");
  const wrong = wrongOf(g, i);
  if (gotIt(g, i)) return { right: true, left: 0 };
  if (wrong.some((x) => x.id === id)) return { right: false, left: TRIES - wrong.length };
  if (wrong.length >= TRIES) throw fail(409, "You have no guesses left for this one.");
  const right = id === g.track;
  g.guesses.push({ i, id, right, points: right ? guessPoints(g.endsAt - LATE_MS - now) : 0 });
  return { right, left: right ? 0 : TRIES - wrong.length - 1 };
}

// Nobody who is here has anything left to say.
export const allGuessed = (g, here) =>
  g.phase === "draw" && here.every((i) => i === g.drawer || gotIt(g, i) || wrongOf(g, i).length >= TRIES);

// The drawing is over: points, and the circuit is told.
export function showTrack(g, now) {
  const right = g.guesses.filter((x) => x.right);
  g.gained = g.points.map(() => 0);
  for (const x of right) g.gained[x.i] = x.points;
  g.gained[g.drawer] = right.length * DRAWER_POINTS;
  g.gained.forEach((p, i) => (g.points[i] += p));
  g.phase = "show";
  g.endsAt = now + SHOW_MS;
}

export function drawTable(g) {
  const rows = g.points.map((points, i) => ({ i, points })).sort((a, b) => b.points - a.points);
  rows.forEach((r, k) => (r.place = k && rows[k - 1].points === r.points ? rows[k - 1].place : k + 1));
  return rows;
}
