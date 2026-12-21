// Run: node frontend/scripts/winter-frost.mjs frontend/public/winter-frost.svg
// Frost for the top-left corner of the menu bar: a fine rime of ice specks,
// thick in the corner and thinning out, with a few small six-armed crystals.
// Seeded, so the file only changes when this script does.
import { writeFileSync } from "node:fs";
let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const W = 420, H = 84;
const f = (n) => n.toFixed(1);
// distance from the corner, squashed so the rime runs further along the top edge
const near = (x, y) => Math.hypot(x / W, (y / H) * 0.9);
const specks = [];
while (specks.length < 650) {
  const x = rnd() * W, y = rnd() * H;
  const d = near(x, y);
  if (rnd() > Math.pow(Math.max(0, 1 - d), 2.2)) continue;
  specks.push(`<circle cx="${f(x)}" cy="${f(y)}" r="${(0.35 + rnd() * 0.75).toFixed(2)}" opacity="${(0.25 + (1 - d) * 0.6 * rnd()).toFixed(2)}"/>`);
}
const crystals = [];
for (let i = 0; i < 40 && crystals.length < 14; i++) {
  const x = Math.pow(rnd(), 1.5) * W * 0.75, y = 4 + rnd() * (H - 14);
  const d = near(x, y);
  if (d > 0.7) continue;
  const r = 2.5 + rnd() * 4 * (1 - d);
  const a0 = rnd() * Math.PI;
  let p = "";
  for (let k = 0; k < 3; k++) {
    const a = a0 + (k * Math.PI) / 3;
    const dx = Math.cos(a) * r, dy = Math.sin(a) * r;
    p += `M${f(x - dx)} ${f(y - dy)}L${f(x + dx)} ${f(y + dy)}`;
  }
  crystals.push(`<path d="${p}" opacity="${(0.45 + (1 - d) * 0.4).toFixed(2)}"/>`);
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><g fill="#eaf6ff">${specks.join("")}</g><g fill="none" stroke="#f2f9ff" stroke-width="0.8" stroke-linecap="round">${crystals.join("")}</g></svg>`;
writeFileSync(process.argv[2], svg);
console.log(specks.length, "specks", crystals.length, "crystals", svg.length, "bytes");
