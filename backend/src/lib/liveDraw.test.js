import { describe, it, expect } from "vitest";
import { DRAW_MS, LINE_MAX, TRIES, addLine, allGuessed, beginDraw, chooseTrack, guessPoints, guessTrack, lineSince, nextTurn, showTrack } from "./liveDraw.js";

const random = (min) => min;
const circuits = Array.from({ length: 30 }, (_, i) => `t${i}`);
function drawing(order = [0, 1, 2]) {
  const g = beginDraw(order);
  nextTurn(g, [...order], order.length, circuits, 0, random);
  chooseTrack(g, 0, 1, "t1", 0);
  return g;
}

describe("Draw and guess, the rules", () => {
  it("lets two draw three times and three or four twice, never offers a circuit twice and passes over who is away", () => {
    expect(beginDraw([1, 0]).order).toEqual([1, 0, 1, 0, 1, 0]);
    expect(beginDraw([2, 0, 1]).order).toEqual([2, 0, 1, 2, 0, 1]);
    expect(beginDraw([2, 0, 1, 4, 3]).order).toHaveLength(5);
    const g = beginDraw([0, 1, 2]);
    const seen = [];
    const drew = [];
    for (nextTurn(g, [0, 2], 3, circuits, 0, random); g.phase !== "over"; nextTurn(g, [0, 2], 3, circuits, 0, random)) {
      seen.push(...g.choices);
      drew.push(g.drawer);
    }
    expect(drew).toEqual([0, 2, 0, 2]);
    expect(new Set(seen).size).toBe(12);
  });

  it("scores a guess by how quickly it came, and the drawer for each", () => {
    expect([DRAW_MS, DRAW_MS / 2, 0, -500].map(guessPoints)).toEqual([10, 7, 4, 4]);
    const g = drawing();
    expect(guessTrack(g, 1, 1, "t5", 1000)).toEqual({ right: false, left: TRIES - 1 });
    expect(guessTrack(g, 1, 1, "t5", 1000)).toEqual({ right: false, left: TRIES - 1 });
    expect(guessTrack(g, 1, 1, "t1", 0)).toEqual({ right: true, left: 0 });
    guessTrack(g, 1, 1, "t1", 0);
    expect(() => guessTrack(g, 0, 1, "t1", 0)).toThrow(/drawing/);
    expect(allGuessed(g, [0, 1, 2])).toBe(false);
    for (const id of ["t2", "t3", "t4", "t5", "t6"]) guessTrack(g, 2, 1, id, 0);
    expect(() => guessTrack(g, 2, 1, "t1", 0)).toThrow(/no guesses/);
    expect(allGuessed(g, [0, 1, 2])).toBe(true);
    showTrack(g, 0);
    expect(g.points).toEqual([3, 10, 0]);
    expect(() => guessTrack(g, 2, 1, "t1", 0)).toThrow(/Too late/);
  });

  it("only sends what is new of a line, also after something was undone", () => {
    const g = drawing();
    const add = (from, ...points) => addLine(g, 0, { turn: 1, from, points });
    add(0, [1, 1], [2, 2], [3.4, 3]);
    expect(lineSince(g, 0, 0, 0)).toEqual({ turn: 1, cuts: 0, from: 0, points: [[1, 1], [2, 2], [3, 3]] });
    expect(lineSince(g, 1, 0, 3)).toBe(null);
    add(3, [4, 4]);
    expect(lineSince(g, 1, 0, 3)).toMatchObject({ from: 3, points: [[4, 4]] });
    add(1);
    add(1, [9, 9]);
    add(2, [8, 8], [7, 7]);
    // Four points from before the cut: only the first still holds.
    expect(lineSince(g, 1, 0, 4)).toEqual({ turn: 1, cuts: 1, from: 1, points: [[9, 9], [8, 8], [7, 7]] });
    expect(lineSince(g, 1, 1, 3)).toMatchObject({ from: 3, points: [[7, 7]] });
    add(0);
    expect(lineSince(g, 1, 1, 4)).toEqual({ turn: 1, cuts: 2, from: 0, points: [] });
  });

  it("takes no line from anybody else, none that is broken and none without an end", () => {
    const g = drawing();
    const add = (i, from, points) => () => addLine(g, i, { turn: 1, from, points });
    expect(add(1, 0, [[1, 1]])).toThrow(/your turn/);
    expect(add(0, 5, [[1, 1]])).toThrow(/missing/);
    for (const bad of [[[1]], [[1, "2"]], [[1, 1001]], [[-1, 0]], [null], "x", Array(301).fill([1, 1])]) expect(add(0, 0, bad)).toThrow(/not a line/);
    for (let n = 0; n < LINE_MAX; n += 300) add(0, n, Array(300).fill([1, 1]))();
    expect(add(0, LINE_MAX, [[1, 1]])).toThrow(/too long/);
  });
});
