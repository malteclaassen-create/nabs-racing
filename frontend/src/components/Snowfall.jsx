import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useWinter } from "../hooks/useWinter.js";
import { useGraphics } from "../hooks/useGraphics.js";
import { useTheme } from "../hooks/useTheme.js";
import { flakeCount, snowOnPath } from "../utils/winter.mjs";
import { bokehSprite, crystalSprite, softSprite } from "./snowSprites.js";
import { createPiles } from "./snowPiles.js";

// Snow drifting down over the site in the winter weeks (see utils/winter.mjs).
//
// One see-through canvas over the page, under the menu bar and every dialog,
// that never takes a click. Kept cheap: a few dozen dots, half as many on a
// phone, and nothing drawn while the tab is in the background. Not shown at
// all when the visitor switched it off in Settings, picked Lite, asked their
// system to reduce motion, or is on the live page.
//
// What moves it besides falling: now and then a gust of wind blows it sideways
// for a few seconds; scrolling carries it along with the page, the near flakes
// more than the far ones; and on a desktop it swirls out of the mouse's way.
//
// And it settles: flakes that come down on a card stay on its top edge and
// pile up, until a finger or the mouse sweeps them off (see snowPiles.js).

function useReducedMotion() {
  const query = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const [reduced, setReduced] = useState(() => !!query?.matches);
  useEffect(() => {
    if (!query) return undefined;
    const change = () => setReduced(query.matches);
    query.addEventListener?.("change", change);
    return () => query.removeEventListener?.("change", change);
  }, [query]);
  return reduced;
}

const between = (a, b) => a + Math.random() * (b - a);

// One flake. Most are far off: small, soft, slow. Fewer are nearer: bigger and
// quicker. About one in ten is a crystal close enough to see its arms,
// turning and tumbling as it falls, and now and then one passes right in front,
// big and out of focus. `depth` (0 far, 1 right in front) also sets how much
// the wind and scrolling move it.
function makeFlake(width, height, anywhere) {
  const roll = Math.random();
  const f =
    roll < 0.55
      ? { kind: "soft", depth: between(0, 0.3), size: between(3, 4.5), alpha: between(0.45, 0.7), fall: between(14, 24), sway: between(4, 10) }
      : roll < 0.86
        ? { kind: "soft", depth: between(0.3, 0.7), size: between(4, 7), alpha: between(0.6, 0.85), fall: between(24, 40), sway: between(8, 16) }
        : roll < 0.97
          ? { kind: "crystal", depth: between(0.7, 0.95), size: between(8, 13), alpha: between(0.75, 0.95), fall: between(36, 56), sway: between(14, 26) }
          : { kind: "bokeh", depth: 1, size: between(16, 26), alpha: between(0.12, 0.22), fall: between(80, 120), sway: between(20, 34) };
  return {
    ...f,
    x: Math.random() * width,
    y: anywhere ? Math.random() * height : -f.size - Math.random() * 40,
    phase: Math.random() * Math.PI * 2,
    spin: between(0.4, 1.2), // how fast it sways from side to side
    design: Math.floor(Math.random() * 3), // which crystal picture
    angle: Math.random() * Math.PI * 2,
    turn: between(0.3, 1.1) * (Math.random() < 0.5 ? -1 : 1), // rad/s
    tumble: Math.random() * Math.PI * 2, // tipping over: seen edge-on it looks narrower
    tumbleRate: between(0.5, 1.3),
    vx: 0, // a push from the mouse, dying away
    vy: 0,
  };
}

export default function Snowfall() {
  const { shown } = useWinter();
  const { lite } = useGraphics();
  const { theme } = useTheme();
  const reduced = useReducedMotion();
  const { pathname } = useLocation();
  const on = shown && !lite && !reduced && snowOnPath(pathname);

  const canvasRef = useRef(null);

  useEffect(() => {
    if (!on) return undefined;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!ctx) return undefined;

    // White on the dark theme; a soft blue-grey on light, where white vanishes.
    const tint = theme === "dark" ? "255, 255, 255" : "148, 163, 184";
    const fade = theme === "dark" ? 1 : 0.8;
    // Flake pictures by kind and size in screen pixels, painted the first time
    // a flake of that size shows up (see snowSprites.js for why per size).
    const sprites = new Map();
    const sprite = (kind, px, design = 0) => {
      const key = `${kind}${design}:${px}`;
      let pic = sprites.get(key);
      if (!pic) {
        pic = kind === "crystal" ? crystalSprite(tint, design, px) : kind === "bokeh" ? bokehSprite(tint, px) : softSprite(tint, px);
        sprites.set(key, pic);
      }
      return pic;
    };
    let dpr = 1;
    let width = 0;
    let height = 0;
    let flakes = [];
    let frame = 0;
    let last = 0;

    // Snow lying on the cards. Where they are is looked up twice a second;
    // below the menu bar's bottom edge is where they can be seen.
    const pileLook =
      theme === "dark"
        ? {
            top: "rgba(242, 247, 253, 0.97)",
            middle: "rgba(226, 235, 247, 0.95)",
            bottom: "rgba(176, 196, 224, 0.92)",
            grain: "rgba(150, 172, 205, 0.22)",
            shine: "rgba(255, 255, 255, 1)",
            edge: null,
            chunk: 0.95,
          }
        : {
            top: "#ffffff",
            middle: "#f4f7fb",
            bottom: "#d5deea",
            grain: "rgba(100, 116, 139, 0.15)",
            shine: null,
            edge: "rgba(148, 163, 184, 0.75)",
            chunk: 1,
          };
    const piles = createPiles(pileLook, () => dpr);
    let navBottom = 0;
    const measure = () => {
      navBottom = document.querySelector("header")?.getBoundingClientRect().bottom || 0;
      piles.measure();
    };
    const stamp = (x, y, size) => {
      const px = Math.max(2, Math.round(size * dpr));
      const s = px / dpr;
      ctx.drawImage(sprite("soft", px), x - s / 2, y - s / 2, s, s);
    };

    // Wind: calm, then every 15 to 35 s a gust that builds over 2 s, holds for
    // 2 s and dies away over 3 s, to one side or the other.
    let wind = 0;
    let gust = null;
    let nextGust = 8 + Math.random() * 10;
    let clock = 0;
    const windAt = (t) => {
      if (!gust && t >= nextGust) gust = { at: t, peak: (Math.random() < 0.5 ? -1 : 1) * (28 + Math.random() * 22) };
      if (!gust) return 0;
      const k = t - gust.at;
      if (k > 7) {
        gust = null;
        nextGust = t + 15 + Math.random() * 20;
        return 0;
      }
      const ramp = k < 2 ? k / 2 : k < 4 ? 1 : 1 - (k - 4) / 3;
      return gust.peak * (ramp * ramp * (3 - 2 * ramp)); // smoothstep: no jolts
    };

    // Scrolling: how far the page moved since the last frame.
    let scrollY = window.scrollY;
    let scrolled = 0;
    const onScroll = () => {
      scrolled += window.scrollY - scrollY;
      scrollY = window.scrollY;
    };

    // The mouse, on screens that have one. Off-screen until it moves.
    const mouse = { x: -9999, y: -9999, t: 0 };
    const fine = window.matchMedia?.("(pointer: fine)").matches;
    // The mouse or a finger moving over a pile sweeps it off, the clumps flying
    // the way it was going.
    const sweepTo = (x, y) => {
      const now = performance.now();
      const dt = Math.max(0.008, (now - mouse.t) / 1000);
      const fresh = now - mouse.t < 150;
      piles.sweep(x, y, fresh ? (x - mouse.x) / dt : 0, fresh ? (y - mouse.y) / dt : 0, window.scrollY);
      mouse.x = x;
      mouse.y = y;
      mouse.t = now;
    };
    const onMove = (e) => sweepTo(e.clientX, e.clientY);
    const onTouch = (e) => {
      const t = e.touches[0];
      if (t) sweepTo(t.clientX, t.clientY);
    };
    const onLeave = () => {
      mouse.x = -9999;
      mouse.y = -9999;
    };
    const REACH = 90;

    const size = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      measure();
      const want = flakeCount(width, height);
      if (flakes.length > want) flakes.length = want;
      while (flakes.length < want) flakes.push(makeFlake(width, height, true));
    };

    const draw = (now) => {
      // A long gap (tab came back, a slow frame) moves nothing more than 50 ms.
      const dt = last ? Math.min((now - last) / 1000, 0.05) : 0;
      last = now;
      clock += dt;
      wind = windAt(clock);
      // Never more than a screen's worth in one frame (a jump to the top of a
      // long page), so the snow doesn't all vanish at once.
      const shift = Math.max(-height, Math.min(height, scrolled));
      scrolled = 0;
      const damp = Math.exp(-3 * dt);

      ctx.clearRect(0, 0, width, height);
      const scrollNow = window.scrollY;
      piles.track(scrollNow, height);
      piles.settle();
      piles.drawChunks(ctx, dt, height, stamp);
      for (const f of flakes) {
        f.phase += f.spin * dt;
        if (fine) {
          const dx = f.x - mouse.x;
          const dy = f.y - mouse.y;
          const d = Math.hypot(dx, dy);
          if (d < REACH && d > 0.1) {
            const push = (1 - d / REACH) * 900 * dt;
            f.vx += (dx / d) * push;
            f.vy += (dy / d) * push;
          }
        }
        f.vx *= damp;
        f.vy *= damp;
        const prevY = f.y;
        f.y += (f.fall + f.vy) * dt - shift * (0.15 + f.depth * 0.35);
        f.x += (Math.sin(f.phase) * f.sway + wind * (0.5 + f.depth) + f.vx) * dt;
        // Out at the bottom (or the top, scrolling down): back in at the other
        // end. Out at a side: in at the other side, so a gust doesn't empty it.
        if (f.y > height + f.size) Object.assign(f, makeFlake(width, height, false));
        else if (f.y < -40) f.y = height + f.size;
        if (f.x < -30) f.x = width + 25;
        else if (f.x > width + 30) f.x = -25;
        // The flakes about as far off as the page come down on the cards (the
        // far specks fall behind them, the blurred ones in front). Not while
        // the page scrolls: that would sweep up every flake it passes.
        if (f.kind !== "bokeh" && f.depth >= 0.3 && !shift && piles.land(f, prevY, scrollNow, navBottom)) {
          Object.assign(f, makeFlake(width, height, false));
          continue;
        }

        ctx.globalAlpha = f.alpha * fade;
        if (f.kind === "crystal") {
          f.angle += f.turn * dt;
          f.tumble += f.tumbleRate * dt;
          const c = Math.cos(f.angle);
          const sn = Math.sin(f.angle);
          const squash = 0.55 + 0.45 * Math.abs(Math.cos(f.tumble));
          const px = 2 * Math.max(4, Math.round(f.size * dpr)); // painted at twice its size
          // Turn it, then squash it along one axis as it tips: one transform.
          ctx.setTransform(c * 0.5, sn * 0.5, -sn * 0.5 * squash, c * 0.5 * squash, dpr * f.x, dpr * f.y);
          ctx.drawImage(sprite("crystal", px, f.design), -px / 2, -px / 2);
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        } else {
          // Drawn at exactly the size it was painted: no shrinking, no flicker.
          const px = Math.max(2, Math.round(f.size * dpr));
          const s = px / dpr;
          ctx.drawImage(sprite(f.kind, px), f.x - s / 2, f.y - s / 2, s, s);
        }
      }
      ctx.globalAlpha = 1;
      frame = requestAnimationFrame(draw);
    };

    const start = () => {
      if (frame) return;
      last = 0;
      frame = requestAnimationFrame(draw);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
    };
    const visibility = () => (document.hidden ? stop() : start());

    size();
    start();
    const remeasure = setInterval(measure, 500);
    // Something above the cards grew or shrank: put the snow back on them now.
    const resized = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    resized?.observe(document.body);
    window.addEventListener("resize", size);
    window.addEventListener("scroll", onScroll, { passive: true });
    if (fine) {
      window.addEventListener("pointermove", onMove, { passive: true });
      document.documentElement.addEventListener("pointerleave", onLeave);
    }
    window.addEventListener("touchstart", onTouch, { passive: true });
    window.addEventListener("touchmove", onTouch, { passive: true });
    document.addEventListener("visibilitychange", visibility);
    return () => {
      stop();
      clearInterval(remeasure);
      resized?.disconnect();
      piles.destroy();
      window.removeEventListener("touchstart", onTouch);
      window.removeEventListener("touchmove", onTouch);
      window.removeEventListener("resize", size);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [on, theme]);

  if (!on) return null;
  return <canvas ref={canvasRef} aria-hidden className="snowfall pointer-events-none fixed inset-0 z-20 h-full w-full" />;
}
