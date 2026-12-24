// The parts of the live games (GamesLive.jsx) that need no React.

export const liveLink = (kind, code) => `/games?play=${kind}&view=live${code ? `&room=${code}` : ""}`;

// What the server just said on top of what the page has. An answer only holds
// the parts that are new, and of a line only the new points.
//
// `offset` is how far the server's clock is ahead of this one. An answer is
// always a little old when it gets here, so the largest difference seen is the
// closest to the truth.
export function mergeLive(old, next, localNow) {
  const room = { ...old, ...next, offset: Math.max(old?.offset ?? -Infinity, next.now - localNow) };
  if (next.phase === "draw" || next.phase === "show") {
    if (next.line) room.line = { ...next.line, points: [...(next.line.from ? old.line.points.slice(0, next.line.from) : []), ...next.line.points] };
  } else delete room.line;
  return room;
}

// Says which points of the line this page has.
export const lineCursor = (room) => room?.line && [room.line.game, room.line.turn, room.line.cuts, room.line.points.length].join(".");

// Whole seconds until `endsAt`, a time of the server's.
export const secondsLeft = (endsAt, offset, localNow) => Math.max(0, Math.ceil((endsAt - localNow - offset) / 1000));

// --- the line on its way out

const BATCH = 300; // points in one message
const GAP = 6; // points closer together than this are one

// The line with one more point, or the same line if that adds nothing.
export function withPoint(line, [x, y], max) {
  const p = [x, y].map((v) => Math.min(1000, Math.max(0, Math.round(v))));
  const last = line.at(-1);
  if (line.length >= max || (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < GAP)) return line;
  return [...line, p];
}

// Keeps count of what the server has of the drawing. One message at a time:
// `next(line)` is what has to be sent, or null, and then `sent` or `failed`.
export function outbox(had = 0) {
  let there = had; // points the server has, -1 when that is not known
  let same = had; // how many of them are still as they were
  let low = Infinity; // cut down to that while a message was out
  let out = null;
  return {
    cut(n) {
      same = Math.min(same, n);
      low = Math.min(low, n);
    },
    next(line) {
      if (out || (there === line.length && same === there)) return null;
      low = Infinity;
      out = { from: same, points: line.slice(same, same + BATCH) };
      return out;
    },
    sent() {
      there = out.from + out.points.length;
      same = Math.min(there, low);
      out = null;
    },
    // `lost`: the server misses a piece, so all of it again.
    failed(lost) {
      there = -1;
      if (lost) same = 0;
      out = null;
    },
  };
}

// --- as text

// The players in the order of a round's times: the quickest first, then the
// jump starts, then who did not press. `times` holds null for both of those.
export const byTime = (times) => times.map((ms, i) => ({ ms, i })).sort((a, b) => (a.ms ?? Infinity) - (b.ms ?? Infinity) || 0);

// How it ended, as a Discord message.
export function liveText({ kind, table, people, url }) {
  const line = (r) => `${r.place}. ${people[r.i].name}: ${r.points}${r.best == null ? "" : ` (best ${r.best} ms)`}`;
  return [`NABS ${kind === "lights" ? "Lights Out live" : "Draw and guess"}`, ...table.map(line), url].join("\n");
}
