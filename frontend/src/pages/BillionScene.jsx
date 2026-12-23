import { useEffect, useRef } from "react";
import { motionOff } from "../hooks/motion.js";
import { BOTTOM, JUMP_MS, LINES, NOTES, depthAt, waterAt } from "./billionDive.mjs";

// ---------------------------------------------------------------------------
// The picture behind One in a Nabsillion: a race car waits on the quay while
// a question is open, and a right answer sends it into the harbour, the rarer
// the deeper. Without one it stays where it is. One
// canvas, drawn from the depth and the clock, so it can be stopped and picked
// up anywhere: it rests while it is off the screen, and with motion turned off
// it only draws the still picture.
//
// phase: "quay" before the first question, "ask" while one is open, "dive" from
// the answer on (first the jump, then the way down), "rest" with the result on
// top. `dive`: a ref with { to, base, points, label, at, ms }, `base` the score
// before it, `at` when it is in the water, times as performance.now(). `hud`: refs of the two numbers that count along.
// ---------------------------------------------------------------------------

const M = 1; // pixels per metre
const PINK = "#f9a8c9";
const GOLD = "#ffd24a";
const rnd = (n) => {
  const x = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
};
const clamp = (x) => Math.min(1, Math.max(0, x));

export default function BillionScene({ phase, score, dive, hud }) {
  const canvas = useRef(null);
  const now = useRef({});
  now.current = { phase, score };
  const still = useRef(null);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el.getContext("2d");
    const font = getComputedStyle(el).fontFamily;
    const quiet = motionOff();
    const s = { carY: null, x: null, before: now.current.phase, cutAt: -1e9, raf: 0, last: 0, seen: true };

    const draw = (t) => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
        el.width = Math.round(w * dpr);
        el.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const { phase: ph, score: sc } = now.current;
      const d = dive.current;
      // A new question after a dive: back up on the quay.
      if (ph === "ask" && s.before === "rest" && d?.points && !quiet) {
        s.cutAt = t;
        s.carY = h - 74;
      }
      s.before = ph;
      const under = ph === "dive" || ph === "rest";
      const wet = under && d?.points > 0;
      const jumping = wet && ph === "dive" && !quiet && t < d.at;
      const p = ph === "dive" && d && !quiet ? clamp((t - d.at) / d.ms) : 1;
      const depth = !under || !d ? 0 : ph === "dive" ? depthAt(d.to, p) : d.to;
      if (hud.depth.current) hud.depth.current.textContent = `${Math.round(depth).toLocaleString("en-GB")} m`;
      if (hud.score.current) hud.score.current.textContent = String(ph === "dive" && d ? d.base + Math.round(depth / 10) : sc);

      // While a question is open the car waits low, below the words.
      const wanted = !under || jumping ? h - 74 : wet ? h * 0.36 : h * 0.36 + 60;
      const dt = Math.min(0.1, (t - s.last) / 1000);
      s.last = t;
      s.carY = s.carY === null || quiet ? wanted : s.carY + (wanted - s.carY) * (1 - Math.exp(-dt * 4));
      const yOf = (metres) => s.carY + (metres - depth) * M;
      const surface = yOf(0) - 48;

      // --- water
      const g = ctx.createLinearGradient(0, 0, 0, h);
      for (let i = 0; i <= 4; i++) g.addColorStop(i / 4, waterAt(depth + ((h * i) / 4 - s.carY) / M));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      if (depth < 400) rays(ctx, w, h, surface, t, 1 - depth / 400);
      life(ctx, w, h, depth, yOf, t);
      if (surface > -60) harbour(ctx, w, surface, t);
      if (yOf(BOTTOM) < h + 40) seabed(ctx, w, h, yOf(BOTTOM) + 17, w * (w < 520 ? 0.34 : 0.5));

      // --- the lines and notes of this dive
      if (wet) {
        const fade = ph === "dive" && !quiet ? clamp((t - d.at) / 350) : 1;
        ctx.textBaseline = "middle";
        ctx.font = `500 12px ${font}`;
        ctx.textAlign = "left";
        for (const [at, text] of NOTES) {
          const y = yOf(at);
          if (y < -20 || y > h + 20) continue;
          ctx.fillStyle = `rgba(255,255,255,${0.42 * fade})`;
          ctx.fillText(text, 16, y);
        }
        for (const line of LINES) {
          const y = yOf(line.depth);
          if (y < -20 || y > h + 20) continue;
          const passed = depth >= line.depth - 4;
          const own = passed && line.points === d.points;
          const colour = own ? (line.points === 100 ? GOLD : PINK) : "#ffffff";
          ctx.globalAlpha = fade * (own ? 1 : passed ? 0.75 : 0.3);
          ctx.strokeStyle = colour;
          ctx.lineWidth = own ? 2.5 : 1.5;
          ctx.setLineDash([7, 6]);
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = colour;
          ctx.textAlign = "right";
          ctx.font = `700 ${own ? 14 : 12}px ${font}`;
          ctx.fillText(`${line.name}  ${line.points}`, w - 14, y - 11);
          ctx.globalAlpha = 1;
        }
      }

      // --- the car
      const bob = quiet ? 0 : Math.sin(t / 700) * 3;
      // Left of the middle on a phone, clear of the names of the lines. Not near
      // the surface: that is where the wall of the quay is.
      const mid = w * (w < 520 && depth > 160 ? 0.34 : 0.5);
      let x = mid;
      let y = s.carY + bob;
      let tilt = quiet ? 0 : Math.sin(t / 900) * 0.04;
      if (!wet || jumping) {
        const e = jumping ? clamp(1 - (d.at - t) / JUMP_MS) : 0;
        const qx = Math.max(62, Math.min(w * 0.17, 92));
        const qy = surface - 41;
        x = qx + (w * 0.5 - qx) * Math.min(1, e * 1.25);
        s.x = x;
        y = qy + (s.carY - qy) * e * e - Math.sin(Math.PI * e) * 34;
        tilt = e === 0 ? 0 : Math.sin(Math.PI * e) * 0.6;
        if (e > 0.62) splash(ctx, w * 0.46, surface, (e - 0.62) / 0.38);
      } else {
        s.x = quiet || s.x == null ? mid : s.x + (mid - s.x) * (1 - Math.exp(-dt * 2.5));
        x = s.x;
      }
      if (ph === "dive" && d && !d.points && !quiet) x += Math.sin(t / 28) * 5 * (1 - p);
      if (wet && !jumping && ph === "dive" && !quiet) {
        const speed = Math.sin(Math.PI * Math.min(1, p * 1.15 + 0.06));
        tilt += Math.max(0, speed) * 0.42;
        trail(ctx, x, y, t, Math.max(0.15, speed), 1);
      } else if (wet && !jumping && !quiet) trail(ctx, x, y, t, 0.12, 0.6);
      if (depth > 200) glow(ctx, x, y, clamp((depth - 200) / 600));
      car(ctx, x, y, tilt, t, depth);

      if (under && d) {
        const since = quiet ? 9999 : t - d.at - d.ms * 0.93;
        if (d.points && since > 0) burst(ctx, x, y, since / 1000, d.points);
        if (ph === "dive" && d.label) label(ctx, font, d.label, x, w, y + 50, d.points > 0);
        if (!d.points && ph === "dive") {
          ctx.fillStyle = `rgba(190,20,40,${0.35 * (1 - p)})`;
          ctx.fillRect(0, 0, w, h);
        }
      }
      // From the bottom back to daylight without a hard cut.
      const cut = clamp((t - s.cutAt) / 450);
      if (cut < 1) {
        ctx.fillStyle = `rgba(3,9,22,${1 - cut})`;
        ctx.fillRect(0, 0, w, h);
      }
    };
    still.current = quiet ? () => draw(performance.now()) : null;

    const loop = () => {
      draw(performance.now());
      s.raf = s.seen ? requestAnimationFrame(loop) : 0;
    };
    const size = new ResizeObserver(() => {
      s.x = null;
      draw(performance.now());
    });
    size.observe(el);
    if (quiet) return () => size.disconnect();
    const io = new IntersectionObserver(([e]) => {
      s.seen = e.isIntersecting;
      if (s.seen && !s.raf) loop();
    });
    io.observe(el);
    loop();
    return () => {
      s.seen = false;
      cancelAnimationFrame(s.raf);
      size.disconnect();
      io.disconnect();
    };
  }, [dive, hud]);

  useEffect(() => still.current?.());

  return <canvas ref={canvas} className="absolute inset-0 h-full w-full rounded-xl" aria-hidden="true" />;
}

// --- the parts ----------------------------------------------------------------------

function rays(ctx, w, h, surface, t, strength) {
  const top = Math.max(0, surface);
  for (let i = 0; i < 4; i++) {
    const x = w * (0.14 + i * 0.24) + Math.sin(t / 2600 + i) * 14;
    const g = ctx.createLinearGradient(0, top, 0, top + 380);
    g.addColorStop(0, `rgba(255,255,255,${0.13 * strength})`);
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x + 34, top);
    ctx.lineTo(x - 40, top + 380);
    ctx.lineTo(x - 120, top + 380);
    ctx.fill();
  }
}

// Something every 45 metres: fish, further down jellyfish, then only lights.
function life(ctx, w, h, depth, yOf, t) {
  const first = Math.max(1, Math.floor((depth - 500) / 45));
  for (let i = first; i * 45 < Math.min(depth + 900, BOTTOM - 40); i++) {
    const at = i * 45 + rnd(i) * 30;
    const y = yOf(at) + Math.sin(t / 1300 + i) * 5;
    if (y < -30 || y > h + 30) continue;
    const dir = rnd(i + 0.5) > 0.5 ? 1 : -1;
    const span = w + 80;
    const x = ((((rnd(i + 0.3) * span + dir * t * (0.008 + rnd(i + 0.7) * 0.02)) % span) + span) % span) - 40;
    if (at < 400) {
      const k = 0.7 + rnd(i + 0.9) * 0.9;
      ctx.fillStyle = "rgba(4,18,38,0.5)";
      for (let n = 0; n < 1 + Math.floor(rnd(i + 0.2) * 3); n++) {
        const fx = x - dir * n * 24;
        const fy = y + (n % 2) * 11;
        ctx.beginPath();
        ctx.ellipse(fx, fy, 9 * k, 3.6 * k, 0, 0, Math.PI * 2);
        ctx.moveTo(fx - dir * 7 * k, fy);
        ctx.lineTo(fx - dir * 14 * k, fy - 4.5 * k);
        ctx.lineTo(fx - dir * 14 * k, fy + 4.5 * k);
        ctx.fill();
      }
    } else if (at < 740) {
      const pulse = 1 + Math.sin(t / 600 + i) * 0.12;
      ctx.fillStyle = "rgba(150,205,255,0.2)";
      ctx.strokeStyle = "rgba(150,205,255,0.22)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(x, y, 11 * pulse, Math.PI, 0);
      ctx.fill();
      for (let n = -2; n <= 2; n++) {
        ctx.beginPath();
        ctx.moveTo(x + n * 4, y);
        ctx.quadraticCurveTo(x + n * 4 + Math.sin(t / 500 + n) * 4, y + 12, x + n * 4, y + 22);
        ctx.stroke();
      }
    } else {
      const a = 0.35 + Math.sin(t / 500 + i * 2) * 0.3;
      ctx.fillStyle = `rgba(140,255,225,${Math.max(0.05, a)})`;
      ctx.beginPath();
      ctx.arc(x, y, 2, 0, Math.PI * 2);
      ctx.arc(x + 16 * dir, y + 6, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function harbour(ctx, w, surface, t) {
  const sky = ctx.createLinearGradient(0, surface - 420, 0, surface);
  sky.addColorStop(0, "#5fb4e8");
  sky.addColorStop(1, "#e6f4fb");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, Math.max(0, surface));
  // the hills behind the town
  ctx.fillStyle = "#b4cfdd";
  ctx.beginPath();
  ctx.moveTo(0, surface);
  ctx.lineTo(0, surface - 96);
  ctx.quadraticCurveTo(w * 0.22, surface - 150, w * 0.45, surface - 82);
  ctx.quadraticCurveTo(w * 0.7, surface - 34, w * 0.8, surface - 62);
  ctx.quadraticCurveTo(w * 0.92, surface - 92, w, surface - 70);
  ctx.lineTo(w, surface);
  ctx.fill();
  for (let i = 0; i * 26 < w; i++) {
    const height = 14 + rnd(i + 3) * 34;
    ctx.fillStyle = ["#e9dccb", "#dfc9b3", "#efe6d8", "#d8bfa9"][i % 4];
    ctx.fillRect(i * 26, surface - height, 23, height);
  }
  // a yacht
  const bx = w * 0.76;
  const by = surface + Math.sin(t / 900) * 2;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(bx - 52, by - 15);
  ctx.lineTo(bx + 62, by - 19);
  ctx.lineTo(bx + 42, by + 6);
  ctx.lineTo(bx - 44, by + 6);
  ctx.fill();
  ctx.fillRect(bx - 30, by - 28, 56, 13);
  ctx.fillRect(bx - 20, by - 37, 30, 10);
  ctx.fillStyle = "#33506b";
  ctx.fillRect(bx - 25, by - 25, 46, 5);
  // the water's edge
  ctx.fillStyle = waterAt(0);
  ctx.beginPath();
  ctx.moveTo(0, surface + 14);
  for (let x = 0; x <= w + 12; x += 12) ctx.lineTo(x, surface + Math.sin(x / 34 + t / 700) * 2.5);
  ctx.lineTo(w, surface + 14);
  ctx.fill();
  // the quay the car stands on, with its kerb
  const qw = Math.max(124, Math.min(w * 0.34, 184));
  const wall = ctx.createLinearGradient(0, surface - 26, 0, surface + 190);
  wall.addColorStop(0, "#77818f");
  wall.addColorStop(0.3, "rgba(60,82,106,0.95)");
  wall.addColorStop(1, "rgba(40,70,100,0)");
  ctx.fillStyle = wall;
  ctx.fillRect(0, surface - 26, qw, 216);
  for (let i = 0; i * 16 < qw; i++) {
    ctx.fillStyle = i % 2 ? "#ffffff" : "#e11d2e";
    ctx.fillRect(i * 16, surface - 30, Math.min(16, qw - i * 16), 6);
  }
}

function seabed(ctx, w, h, y, mid) {
  ctx.fillStyle = "#1b2436";
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(0, y + 8);
  for (let x = 0; x <= w + 20; x += 20) ctx.lineTo(x, y + Math.sin(x / 60) * 5);
  ctx.lineTo(w, h);
  ctx.fill();
  // the finish line
  for (let i = 0; i < 12; i++) {
    for (let k = 0; k < 2; k++) {
      ctx.fillStyle = (i + k) % 2 ? "#f4f6fa" : "#0b0f18";
      ctx.fillRect(mid - 72 + i * 12, y + 12 + k * 12, 12, 12);
    }
  }
}

// A single-seater from the side, nose to the right, about 104 long.
function car(ctx, x, y, tilt, t, depth) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  const body = "#ec5f98";
  ctx.fillStyle = "#121826";
  ctx.fillRect(-51, -19, 5, 20); // rear wing
  ctx.fillRect(-54, -21, 17, 4);
  ctx.fillRect(38, 9, 17, 3); // front wing
  ctx.fillRect(-26, 9, 52, 3); // floor
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(-46, 0);
  ctx.quadraticCurveTo(-28, -16, -9, -18); // engine cover
  ctx.lineTo(-4, -18);
  ctx.lineTo(-1, -8);
  ctx.lineTo(13, -7); // cockpit
  ctx.quadraticCurveTo(36, -3, 53, 6); // nose
  ctx.lineTo(50, 9);
  ctx.lineTo(-44, 9);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(-34, 2);
  ctx.lineTo(18, 0);
  ctx.lineTo(44, 5);
  ctx.lineTo(-34, 5);
  ctx.fill();
  ctx.fillStyle = "#ffd24a"; // helmet
  ctx.beginPath();
  ctx.arc(5, -10, 5.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#121826";
  ctx.fillRect(6, -12, 5, 3.4);
  for (const wx of [-32, 31]) {
    ctx.fillStyle = "#0b0f18";
    ctx.beginPath();
    ctx.arc(wx, 6, 10.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#6b7688";
    ctx.beginPath();
    ctx.arc(wx, 6, 4.6, 0, Math.PI * 2);
    ctx.fill();
  }
  // The rain light: on once it gets dark.
  if (depth > 250 && Math.floor(t / 260) % 2 === 0) {
    const g = ctx.createRadialGradient(-52, 2, 0, -52, 2, 26);
    g.addColorStop(0, "rgba(255,50,50,0.95)");
    g.addColorStop(0.2, "rgba(255,40,40,0.5)");
    g.addColorStop(1, "rgba(255,40,40,0)");
    ctx.fillStyle = g;
    ctx.fillRect(-80, -26, 56, 56);
  }
  ctx.restore();
}

function glow(ctx, x, y, strength) {
  const g = ctx.createRadialGradient(x, y, 10, x, y, 150);
  g.addColorStop(0, `rgba(150,205,255,${0.26 * strength})`);
  g.addColorStop(1, "rgba(150,205,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(x - 150, y - 150, 300, 300);
}

// Air on its way up. Worked out from the clock, nothing is remembered.
function trail(ctx, x, y, t, speed, alpha) {
  ctx.lineWidth = 1.3;
  const n = Math.round(8 + speed * 26);
  for (let i = 0; i < n; i++) {
    const life = (t / (1500 - speed * 700) + rnd(i)) % 1;
    const bx = x - 30 + rnd(i + 0.4) * 60 + Math.sin(t / 240 + i) * 5;
    const by = y - 12 - life * (90 + speed * 190);
    ctx.strokeStyle = `rgba(255,255,255,${0.6 * (1 - life) * alpha})`;
    ctx.beginPath();
    ctx.arc(bx, by, 1.5 + rnd(i + 0.8) * 4, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function splash(ctx, x, y, e) {
  ctx.fillStyle = `rgba(255,255,255,${0.9 * (1 - e)})`;
  for (let i = 0; i < 26; i++) {
    const a = -Math.PI * (0.12 + 0.76 * rnd(i));
    const v = 50 + rnd(i + 0.5) * 80;
    ctx.beginPath();
    ctx.arc(x + Math.cos(a) * v * e, y + Math.sin(a) * v * e * 1.3 + 95 * e * e, 2 + rnd(i + 0.2) * 3, 0, Math.PI * 2);
    ctx.fill();
  }
}

// The stop at the line. The rarest one gets gold, and more of it.
function burst(ctx, x, y, s, points) {
  const top = points === 100;
  const long = top ? 2.2 : 1;
  if (s > long) return;
  const e = 1 - (1 - s / long) ** 2;
  const reach = top ? 230 : 60 + points * 0.7;
  const colour = top ? "255,210,74" : "249,168,201";
  ctx.strokeStyle = `rgba(${colour},${0.8 * (1 - e)})`;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(x, y, 30 + reach * e, 0, Math.PI * 2);
  ctx.stroke();
  const n = top ? 70 : 12 + Math.round(points / 5);
  for (let i = 0; i < n; i++) {
    const a = rnd(i) * Math.PI * 2;
    const v = reach * (0.4 + rnd(i + 0.5) * 0.8) * e;
    ctx.fillStyle = `rgba(${i % 3 ? colour : "255,255,255"},${1 - e})`;
    ctx.beginPath();
    ctx.arc(x + Math.cos(a) * v, y + Math.sin(a) * v, 1.5 + rnd(i + 0.2) * 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

// The answer, under the car on the way down.
function label(ctx, font, text, x, w, y, right) {
  ctx.font = `800 17px ${font}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const width = Math.min(ctx.measureText(text).width + 28, w - 24);
  const at = Math.min(Math.max(x, width / 2 + 12), w - width / 2 - 12);
  ctx.fillStyle = "rgba(6,14,30,0.82)";
  ctx.beginPath();
  ctx.roundRect(at - width / 2, y - 17, width, 34, 9);
  ctx.fill();
  ctx.fillStyle = right ? "#ffffff" : "#ff8c98";
  ctx.fillText(text, at, y + 1, width - 20);
}
