// Writes backend/src/data/circuitOutlines.json from the outlines the site
// draws (frontend/src/data/circuits.js), for the daily track puzzle. Run it
// after a circuit was added there: node backend/scripts/export-circuit-outlines.mjs
import { writeFileSync } from "node:fs";
import { CIRCUITS } from "../../frontend/src/data/circuits.js";

const out = Object.fromEntries(Object.entries(CIRCUITS).map(([key, c]) => [key, { box: c.box, path: c.path }]));
writeFileSync(new URL("../src/data/circuitOutlines.json", import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
console.log(`${Object.keys(out).length} outlines`);
