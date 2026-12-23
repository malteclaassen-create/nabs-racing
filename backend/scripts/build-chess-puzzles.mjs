// Turns puzzles fetched from Lichess (https://lichess.org/api/puzzle/batch/<theme>,
// public domain, CC0) into src/data/chessPuzzles.json, the bank the daily chess
// puzzle is drawn from. Every one is played through before it is kept.
//   node scripts/build-chess-puzzles.mjs <folder with the fetched .json files>
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chess } from "chess.js";

const folder = process.argv[2];
const out = new URL("../src/data/chessPuzzles.json", import.meta.url);
const MIN = 900;
const MAX = 1750;
const seen = new Map();
for (const f of readdirSync(folder).filter((x) => x.endsWith(".json"))) {
  for (const { game, puzzle } of JSON.parse(readFileSync(join(folder, f), "utf8")).puzzles) {
    // Two or three moves to find: one is a glance, four is an evening.
    const own = Math.ceil(puzzle.solution.length / 2);
    if (seen.has(puzzle.id) || puzzle.rating < MIN || puzzle.rating > MAX || own < 2 || own > 3 || puzzle.solution.length % 2 === 0) continue;
    try {
      const c = new Chess();
      let last = null;
      for (const san of game.pgn.split(" ")) last = c.move(san);
      const fen = c.fen();
      for (const m of puzzle.solution) c.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
      seen.set(puzzle.id, { id: puzzle.id, fen, last: last.from + last.to, moves: puzzle.solution, rating: puzzle.rating, mate: c.isCheckmate() });
    } catch (e) {
      console.warn("left out", puzzle.id, e.message);
    }
  }
}
const bank = [...seen.values()].sort((a, b) => a.id.localeCompare(b.id));
writeFileSync(out, `[\n${bank.map((p) => JSON.stringify(p)).join(",\n")}\n]\n`);
console.log(bank.length, "puzzles,", bank.filter((p) => p.mate).length, "end in mate, ratings", Math.min(...bank.map((p) => p.rating)), "to", Math.max(...bank.map((p) => p.rating)));
