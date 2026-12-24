// The drawing of every circuit, read once for all the games that show one.
import { readFileSync } from "node:fs";

export const OUTLINES = JSON.parse(readFileSync(new URL("../data/circuitOutlines.json", import.meta.url), "utf8"));
