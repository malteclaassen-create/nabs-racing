import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { puzzleAfter, legalInPuzzle, isMove, CLOCKS, START_MS, clocksAt, deadlineOf, settle, moved, resigned, positionOf } from "./chess.js";

const PUZZLES = JSON.parse(readFileSync(new URL("../data/chessPuzzles.json", import.meta.url), "utf8"));

describe("the daily puzzle", () => {
  it("can be solved, every one of them", () => {
    expect(PUZZLES.length).toBeGreaterThan(365);
    for (const p of PUZZLES) {
      const s = puzzleAfter(p, p.moves.filter((_, i) => i % 2 === 0));
      expect([s.solved, s.points, s.wrong.length], p.id).toEqual([true, 10, 0]);
    }
  });
  // White: Ra8 is mate as well as Rb8 (two rooks against a shut in king).
  const p = { id: "x", fen: "6k1/5ppp/8/8/8/8/8/RR4K1 w - - 0 1", last: "g8g8", moves: ["a1a8"], mate: true };
  it("takes a mate it did not think of, and three wrong moves end it", () => {
    expect(puzzleAfter(p, ["b1b8"]).solved).toBe(true);
    const one = puzzleAfter(p, ["a1a2"]);
    expect([one.left, one.fen, one.done, one.solution]).toEqual([2, p.fen, false, null]);
    expect(puzzleAfter(p, ["a1a2", "a1a8"]).points).toBe(6);
    const lost = puzzleAfter(p, ["a1a2", "a1a3", "a1a4"]);
    expect([lost.done, lost.solved, lost.points, lost.solution]).toEqual([true, false, 0, ["Ra8#"]]);
  });
  it("knows a move from nonsense", () => {
    expect(isMove("e7e8q")).toBe(true);
    for (const m of ["e9e4", "", null, {}, "e2e4k"]) expect(isMove(m)).toBe(false);
    expect(legalInPuzzle(puzzleAfter(p, []), "a1b2")).toBe(false);
  });
});

const T = 1_000_000;
const game = (clock, moves = [], extra = {}) => ({ status: "active", clock, moves, whiteMs: CLOCKS[clock].base || 0, blackMs: CLOCKS[clock].base || 0, turnAt: T, createdAt: T, drawBy: null, ...extra });
const run = (g, moves, gap = 1000) => moves.reduce((s, m, i) => moved(s, m, T + (i + 1) * gap), g);

describe("a game", () => {
  it("only takes moves of the side whose turn it is", () => {
    expect(moved(game("d1"), "e7e5", T)).toBe(null);
    expect(moved(game("d1"), "e2e5", T)).toBe(null);
    expect(moved(game("d1"), "e2e4", T).moves).toEqual(["e2e4"]);
  });
  it("ends with mate, stalemate and the same position three times", () => {
    expect(run(game("d1"), ["f2f3", "e7e5", "g2g4", "d8h4"])).toMatchObject({ status: "done", result: "black", reason: "mate" });
    const dance = ["g1f3", "g8f6", "f3g1", "f6g8"];
    expect(run(game("d1"), [...dance, ...dance])).toMatchObject({ result: "draw", reason: "repetition" });
    const stale = "e2e3 a7a5 d1h5 a8a6 h5a5 h7h5 h2h4 a6h6 a5c7 f7f6 c7d7 e8f7 d7b7 d8d3 b7b8 d3h7 b8c8 f7g6 c8e6".split(" ");
    expect(run(game("d1"), stale)).toMatchObject({ result: "draw", reason: "stalemate" });
  });
  it("runs the live clocks from the third move on, with the bonus", () => {
    const g = run(game("b3"), ["e2e4", "e7e5"], 5000);
    expect([g.whiteMs, g.blackMs]).toEqual([180_000, 180_000]);
    expect(clocksAt(g, g.turnAt + 4000)).toEqual({ white: 176_000, black: 180_000 });
    expect(moved(g, "g1f3", g.turnAt + 4000).whiteMs).toBe(178_000);
  });
  it("is lost on time, but not before both have moved", () => {
    const early = game("b3", ["e2e4"]);
    expect(settle(early, T + START_MS - 1)).toBe(early);
    expect(settle(early, T + START_MS)).toMatchObject({ status: "gone", reason: "nostart" });
    const g = game("d1", ["e2e4", "e7e5"]);
    expect(settle(g, deadlineOf(g) - 1)).toBe(g);
    expect(settle(g, deadlineOf(g))).toMatchObject({ status: "done", result: "black", reason: "timeout" });
    expect(resigned(early, "white").status).toBe("gone");
    expect(resigned(g, "white").result).toBe("black");
  });
  it("lets a challenge run out", () => {
    const open = game("b3", [], { status: "open" });
    expect(settle(open, T + 14 * 60_000)).toBe(open);
    expect(settle(open, T + 16 * 60_000).status).toBe("gone");
    expect(settle({ ...open, clock: "d1" }, T + 16 * 60_000).status).toBe("open");
  });
  it("keeps a draw offer until the other side moves", () => {
    const g = game("d1", ["e2e4", "e7e5"], { drawBy: "white" });
    const a = moved(g, "g1f3", T);
    expect(a.drawBy).toBe("white");
    expect(moved(a, "b8c6", T).drawBy).toBe(null);
  });
  it("writes the moves down", () => {
    expect(positionOf(["e2e4", "e7e5"])).toMatchObject({ last: "e7e5", sans: ["e4", "e5"] });
  });
});
