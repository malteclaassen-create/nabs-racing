// ---------------------------------------------------------------------------
// Guess the driver: a driver of the season being raced, told by their card.
// Six guesses; every wrong one opens the next clue, from the ratings on the
// card down to the team they drive for.
// ---------------------------------------------------------------------------
import { makeRng } from "./rng.js";
import { GameError } from "./errors.js";

export const MAX_DRIVER_GUESSES = 6;

// This season's numbers for one driver, from the rounds already raced.
function seasonLine(data, driverId) {
  const own = data.rounds
    .filter((r) => r.seasonId === data.activeSeason?.id)
    .map((r) => r.results.find((x) => x.driverId === driverId))
    .filter(Boolean);
  const places = own.map((x) => x.position).filter((p) => p != null);
  return {
    starts: own.length,
    wins: places.filter((p) => p === 1).length,
    podiums: places.filter((p) => p <= 3).length,
    best: places.length ? Math.min(...places) : null,
  };
}

export function driverClues(card, data) {
  const d = data.drivers.get(card.driverId) || {};
  const team = data.teams.get(d.teamId) || card.team || {};
  const r = card.ratings || {};
  return [
    { kind: "ratings", overall: r.overall ?? null, pac: r.pac ?? null },
    { kind: "ratings2", rac: r.rac ?? null, awa: r.aha ?? null, exp: r.exp ?? null },
    { kind: "season", seasonName: data.activeSeason?.name || "", ...seasonLine(data, card.driverId) },
    { kind: "origin", country: d.country || null, number: d.number ?? null },
    { kind: "seat", tier: d.tier ?? card.tier ?? null, color: team.color || null },
    { kind: "team", team: team.name || null, initial: (card.name || "?").trim().charAt(0).toUpperCase() },
  ];
}

export const guessDriver = {
  id: "driver",
  title: "Guess the driver",
  needsData: true,
  maxMoves: MAX_DRIVER_GUESSES,

  prepare(seed, data) {
    const rng = makeRng(`driver|${seed}`);
    const pool = data.cards.filter((c) => data.drivers.has(c.driverId) && c.ratings);
    if (pool.length < 2) throw new GameError("Not enough rated drivers yet", 503);
    // Drivers who have actually raced make fairer puzzles than a reserve
    // with one start.
    const regulars = pool.filter((c) => (c.starts || 0) >= 2);
    const card = rng.pick(regulars.length >= 6 ? regulars : pool);
    const options = pool
      .map((c) => ({ id: c.driverId, name: c.name }))
      .filter((o, i, all) => all.findIndex((x) => x.name === o.name) === i)
      .sort((a, b) => a.name.localeCompare(b.name));
    return {
      answer: { id: card.driverId, name: card.name },
      clues: driverClues(card, data),
      options,
    };
  },

  checkMove(puzzle, moves, raw) {
    const id = String(raw?.guess || "");
    if (!puzzle.options.some((o) => o.id === id)) throw new GameError("Pick a driver from the list");
    if (moves.some((m) => m.guess === id)) throw new GameError("You already tried that one");
    return { guess: id };
  },

  state(puzzle, moves) {
    const won = moves.some((m) => m.guess === puzzle.answer.id);
    const done = won || moves.length >= MAX_DRIVER_GUESSES;
    const shown = done ? puzzle.clues.length : Math.min(puzzle.clues.length, moves.length + 1);
    const byId = new Map(puzzle.options.map((o) => [o.id, o]));
    return {
      done,
      won,
      score: won ? (MAX_DRIVER_GUESSES + 1 - moves.length) * 100 : 0,
      view: {
        clues: puzzle.clues.slice(0, shown),
        totalClues: puzzle.clues.length,
        guesses: moves.map((m) => ({ ...byId.get(m.guess), right: m.guess === puzzle.answer.id })),
        options: puzzle.options,
        maxGuesses: MAX_DRIVER_GUESSES,
        ...(done ? { answer: puzzle.answer } : {}),
      },
    };
  },
};
