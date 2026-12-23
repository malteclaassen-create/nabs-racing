// Writes backend/scripts/circuit-starts.json: where on the site's outline the
// start line is, and whether the outline runs the way the circuit is raced.
// The outlines come from OpenStreetMap and promise neither.
//
// The answer is in Assetto Corsa: a track's ai/fast_lane.ai is a lap that
// begins at the timing gate and runs the racing direction. Each one is laid
// over our outline, turned and moved until it fits, and the fit says where its
// first point lands. Checked against the AC_TIME_0 gate in the track models
// (2026-12): 3 to 15 m apart on every one of these, except where GATE says so.
//
//   node backend/scripts/find-circuit-starts.mjs ["C:/.../assettocorsa"]
//   node backend/scripts/export-circuit-outlines.mjs
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { CIRCUITS } from "../../frontend/src/data/circuits.js";
import { fitLap, pathPoints } from "../src/lib/skillGames.js";

const AC = process.argv[2] || "C:/Program Files (x86)/Steam/steamapps/common/assettocorsa";
const TRACKS = {
  Melbourne: "bf1_01_australia2026/australia 2026_bf1",
  Mugello: "mugello",
  Most: "rt_autodrom_most/nabs_most_no_chicane",
  Bahrain: "bahrain",
  Monza: "monza",
  Jeddah: "jeddah_2021_chq",
  Nurburgring: "ks_nurburgring/layout_gp_b",
  Spa: "spa/2022",
  Imola: "fn_imola",
  Turkey: "istanbul_park/1",
  COTA: "cota_2022/f1",
  Interlagos: "vhe_interlagos/gp",
  RedBullRing: "fn_redbullring/layout_gp",
  Baku: "baku_2022",
  Barcelona: "fn_barcelona/barcelona_2023",
  Montreal: "canada_2021",
  Monaco: "monaco_2020/monaco_f1_2022",
  MagnyCours: "magny_cours/layout_f1_2008",
  PaulRicard: "paul_ricard_2019/club_practice",
  Zandvoort: "zandvoort2023/2023",
  Hockenheim: "vhe_hockenheim/gp",
  Hungaroring: "rt_hungaroring",
  Silverstone: "ks_silverstone/gp",
  Suzuka: "rt_suzuka/suzukagp",
  Sepang: "acu_sepang",
  Singapore: "singapore_2020/layout_f1_2025",
  Shanghai: "china_gp",
  Miami: "miami_f1",
  LasVegas: "lasvegas23",
  WatkinsGlen: "lilski_watkins_glen/boot_classic",
  Mexico: "acu_mexico_2021",
  Losail: "fn_losail",
  YasMarina: "abu_dhabi_2021_chq",
  Portimao: "algarve_portimao_2023",
  Madrid: "madrid_street_circuit_2026",
  Fuji: "rt_fuji_speedway/layout_gp",
  RoadAmerica: "lilski_road_america/gp_lfm",
  Zolder: "rt_zolder",
  Bathurst: "acu_bathurst",
  LeMans: "lemans_2017/lights",
  Daytona: "rt_daytona/tri-oval",
  Poznan: "rs_tor_poznanl/60_pits",
  Talladega: "aa_talladega",
};
// The share of the lap from the lane's first point to the gate.
const GATE = { PaulRicard: 0.0213 };

function lane(file) {
  const b = readFileSync(file);
  const n = b.readInt32LE(4);
  const step = Math.max(1, Math.floor(n / 1500));
  const pts = [];
  for (let i = 0; i < n; i += step) pts.push([b.readFloatLE(16 + i * 20), b.readFloatLE(24 + i * 20)]);
  return pts;
}

const out = {};
for (const [key, dir] of Object.entries(TRACKS)) {
  const file = `${AC}/content/tracks/${dir}/ai/fast_lane.ai`;
  if (!existsSync(file)) {
    console.log(`${key}: not installed (${dir})`);
    continue;
  }
  const { match, start, reversed } = fitLap(lane(file), pathPoints(CIRCUITS[key].path));
  if (match < 0.998) {
    console.log(`${key}: ${dir} is another layout (${match.toFixed(4)})`);
    continue;
  }
  const at = start + (reversed ? -1 : 1) * (GATE[key] || 0);
  out[key] = { at: Math.round((((at % 1) + 1) % 1) * 10_000) / 10_000, reversed };
}
writeFileSync(new URL("./circuit-starts.json", import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
console.log(`${Object.keys(out).length} starts, without one: ${Object.keys(CIRCUITS).filter((k) => !out[k]).join(", ")}`);
