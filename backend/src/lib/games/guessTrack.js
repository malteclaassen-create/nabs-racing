// ---------------------------------------------------------------------------
// Guess the track: six guesses, and every wrong one opens the next clue. The
// clues go from vague to obvious: what kind of circuit it is, its layout, its
// history in the league, part of its outline, the country with a famous
// corner, and at last the whole outline.
// ---------------------------------------------------------------------------
import { makeRng } from "./rng.js";
import { GameError } from "./errors.js";

export const MAX_TRACK_GUESSES = 6;

function nameOf(data, driverId) {
  return data.drivers.get(driverId)?.name || null;
}

export function trackClues(track, data) {
  const f = track.facts || {};
  const raced = track.raced || [];
  const last = raced[raced.length - 1] || null;
  return [
    { kind: "character", types: track.types || [], km: f.km ? Math.round(f.km * 10) / 10 : null },
    { kind: "layout", turns: f.turns ?? null, opened: f.opened ?? null },
    {
      kind: "league",
      times: raced.length,
      last: last
        ? { seasonName: last.seasonName, round: last.number, winner: last.winnerId ? nameOf(data, last.winnerId) : null }
        : null,
    },
    { kind: "outline", path: track.path, box: track.box, part: 0.4 },
    { kind: "place", country: track.country, countryName: track.countryName, corner: (f.corners || [])[0] || null },
    { kind: "outline", path: track.path, box: track.box, part: 1 },
  ];
}

export const guessTrack = {
  id: "track",
  title: "Guess the track",
  needsData: true,
  maxMoves: MAX_TRACK_GUESSES,

  prepare(seed, data) {
    const rng = makeRng(`track|${seed}`);
    const tracks = data.tracks.filter((t) => t.path);
    if (!tracks.length) throw new GameError("No circuits to guess yet", 503);
    // Mostly circuits the league has raced, now and then any of the others.
    const raced = tracks.filter((t) => t.raced.length > 0);
    const pool = raced.length >= 3 && rng.next() < 0.8 ? raced : tracks;
    const answer = rng.pick(pool);
    return {
      answer: { key: answer.key, name: answer.name, country: answer.country, countryName: answer.countryName },
      clues: trackClues(answer, data),
      options: tracks
        .map((t) => ({ key: t.key, name: t.name, country: t.country, countryName: t.countryName }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  },

  checkMove(puzzle, moves, raw) {
    const key = String(raw?.guess || "");
    if (!puzzle.options.some((o) => o.key === key)) throw new GameError("Pick a circuit from the list");
    if (moves.some((m) => m.guess === key)) throw new GameError("You already tried that one");
    return { guess: key };
  },

  state(puzzle, moves) {
    const won = moves.some((m) => m.guess === puzzle.answer.key);
    const done = won || moves.length >= MAX_TRACK_GUESSES;
    const shown = done ? puzzle.clues.length : Math.min(puzzle.clues.length, moves.length + 1);
    const byKey = new Map(puzzle.options.map((o) => [o.key, o]));
    return {
      done,
      won,
      score: won ? (MAX_TRACK_GUESSES + 1 - moves.length) * 100 : 0,
      view: {
        clues: puzzle.clues.slice(0, shown),
        totalClues: puzzle.clues.length,
        guesses: moves.map((m) => ({ ...byKey.get(m.guess), right: m.guess === puzzle.answer.key })),
        options: puzzle.options,
        maxGuesses: MAX_TRACK_GUESSES,
        ...(done ? { answer: puzzle.answer } : {}),
      },
    };
  },
};
