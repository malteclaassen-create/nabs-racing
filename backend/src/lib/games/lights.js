// ---------------------------------------------------------------------------
// Start lights: five red lights come on one a second, stay on for a moment
// nobody can predict, then go out. Tap as soon as they do. Five starts; each
// is worth 500 points minus the reaction time in milliseconds. A tap while
// the lights are still on, or quicker than 0.1 s after they go out (a guess,
// not a reaction), is a jump start and scores nothing.
//
// The reaction is timed by the page, as nothing else can time it closely
// enough. What is checked here is that the start took at least as long as
// the lights did, so a start cannot be sent in without sitting through them.
// The waits are part of the puzzle, so a duel or a daily has the same ones
// for everybody.
// ---------------------------------------------------------------------------
import { makeRng } from "./rng.js";
import { GameError } from "./errors.js";

export const STARTS = 5;
export const LIGHT_EVERY_MS = 1000; // one more light each second, five in all
export const SEQUENCE_MS = 5 * LIGHT_EVERY_MS; // from Start to all five on
export const MIN_REACTION_MS = 100;
// No tap by then: the start is over, for nothing.
export const MAX_REACTION_MS = 1500;
const BASE = 500;
// Slack for the clocks on both ends before a start counts as too quick to be real.
const SLACK_MS = 600;
// Five starts with an average of 0.3 s or better and no jump start.
export const LIGHTS_WIN_AT = STARTS * (BASE - 300);

// A start sent in sooner than the lights could have gone out.
const tooSoon = (m, hold) => Number.isFinite(m.ms) && m.ms < SEQUENCE_MS + hold - SLACK_MS;

export function startPoints(m, hold) {
  if (m.jump || tooSoon(m, hold)) return 0;
  return Math.max(0, BASE - m.reaction);
}

export const lights = {
  id: "lights",
  title: "Start lights",
  needsData: false,
  maxMoves: STARTS,

  prepare(seed) {
    const rng = makeRng(`lights|${seed}`);
    // Between 0.2 and 3 seconds, to the 10 ms.
    return { holds: Array.from({ length: STARTS }, () => 200 + rng.int(281) * 10) };
  },

  // A start as the page sends it: { jump: true } for a tap with the lights
  // on, else { reaction } in milliseconds after they went out.
  checkMove(puzzle, moves, raw) {
    if (moves.length >= puzzle.holds.length) throw new GameError("All five starts are done");
    if (raw?.jump === true) return { jump: true };
    const r = Math.round(Number(raw?.reaction));
    if (!Number.isFinite(r) || r < 0) throw new GameError("No reaction time");
    if (r < MIN_REACTION_MS) return { jump: true };
    return { reaction: Math.min(r, MAX_REACTION_MS) };
  },

  state(puzzle, moves) {
    const starts = moves.map((m, i) => {
      const hold = puzzle.holds[i];
      const jump = !!m.jump || tooSoon(m, hold);
      return { reaction: jump ? null : m.reaction, jump, points: startPoints(m, hold) };
    });
    const done = starts.length >= puzzle.holds.length;
    const score = starts.reduce((s, x) => s + x.points, 0);
    return {
      done,
      won: done && score >= LIGHTS_WIN_AT,
      score,
      view: {
        total: puzzle.holds.length,
        index: starts.length,
        starts,
        // How long the lights stay on in the start being played.
        hold: done ? null : puzzle.holds[starts.length],
        lightEveryMs: LIGHT_EVERY_MS,
        maxReactionMs: MAX_REACTION_MS,
        minReactionMs: MIN_REACTION_MS,
      },
    };
  },
};
