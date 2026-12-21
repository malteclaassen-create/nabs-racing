// ---------------------------------------------------------------------------
// NABS Wordle: guess a five-letter racing word in six tries. Every guess must
// be a real word (data/games/words5.txt) or one of the racing answers below;
// each letter comes back green (right spot), yellow (in the word, elsewhere)
// or grey (not in it), with repeated letters marked the way Wordle does it.
// ---------------------------------------------------------------------------
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { makeRng } from "./rng.js";
import { GameError } from "./errors.js";

const DIR = path.dirname(fileURLToPath(import.meta.url));

// The words a puzzle can be. All five letters, all about racing: the sport,
// the car, the circuits and the names everybody knows.
export const ANSWERS = [
  // the race
  "apron", "armco", "brake", "chase", "crash", "drift", "slick", "tyres", "wheel", "racer",
  "flags", "speed", "track", "point", "motor", "turbo", "shift", "gears", "drive", "steer",
  "kerbs", "grass", "skids", "spins", "stall", "start", "grids", "light", "final", "title",
  "crown", "medal", "champ", "rival", "duels", "slide", "bends", "curve", "rally", "karts",
  "pilot", "crews", "stint", "fuels", "nitro", "valve", "wings", "floor", "draft", "round",
  "teams", "timer", "clock", "split", "delta", "green", "black", "walls", "glove", "boots",
  "visor", "seats", "pedal", "lever", "smoke", "spark", "flame", "bumps", "dents", "wreck",
  "lunge", "block", "leads", "sweep", "close", "radio", "squad", "boxed", "power", "rapid",
  "crest", "dives", "climb", "races", "raced", "cheer", "crowd", "stand", "prize", "glory",
  "pitch", "poles", "grips", "decal", "lines",
  // circuits
  "monza", "imola", "miami", "jerez", "sochi", "dijon", "assen",
  // teams and names
  "lotus", "honda", "brawn", "march", "manor", "senna", "prost", "lauda", "clark", "alesi",
  "massa", "rossi", "perez", "sainz", "albon", "gasly", "glock", "sutil", "jones", "panis",
].filter((w, i, all) => /^[a-z]{5}$/.test(w) && all.indexOf(w) === i);

let ALLOWED = null;
function allowed() {
  if (!ALLOWED) {
    const text = readFileSync(path.join(DIR, "../../data/games/words5.txt"), "utf8");
    ALLOWED = new Set(text.split("\n").map((l) => l.trim()).filter((l) => /^[a-z]{5}$/.test(l)));
    for (const w of ANSWERS) ALLOWED.add(w);
  }
  return ALLOWED;
}

export const MAX_GUESSES = 6;

// "g" right spot, "y" in the word elsewhere, "b" not in it. Greens first, then
// yellows from what is left over, so a letter guessed twice that the answer has
// once is only coloured once.
export function markGuess(guess, answer) {
  const marks = Array(5).fill("b");
  const left = {};
  for (let i = 0; i < 5; i++) {
    if (guess[i] === answer[i]) marks[i] = "g";
    else left[answer[i]] = (left[answer[i]] || 0) + 1;
  }
  for (let i = 0; i < 5; i++) {
    if (marks[i] === "g") continue;
    if (left[guess[i]] > 0) {
      marks[i] = "y";
      left[guess[i]]--;
    }
  }
  return marks.join("");
}

export const wordle = {
  id: "wordle",
  title: "Wordle",
  needsData: false,
  maxMoves: MAX_GUESSES,

  prepare(seed) {
    const rng = makeRng(`wordle|${seed}`);
    return { answer: rng.pick(ANSWERS) };
  },

  checkMove(puzzle, moves, raw) {
    const guess = String(raw?.guess || "").trim().toLowerCase();
    if (!/^[a-z]{5}$/.test(guess)) throw new GameError("Five letters, please");
    if (!allowed().has(guess)) throw new GameError("Not in the word list");
    return { guess };
  },

  state(puzzle, moves) {
    const rows = moves.map((m) => ({ guess: m.guess, marks: markGuess(m.guess, puzzle.answer) }));
    const won = rows.some((r) => r.marks === "ggggg");
    const done = won || rows.length >= MAX_GUESSES;
    const score = won ? (MAX_GUESSES + 1 - rows.length) * 100 : 0;
    return {
      done,
      won,
      score,
      view: { rows, maxGuesses: MAX_GUESSES, ...(done ? { answer: puzzle.answer } : {}) },
    };
  },
};
