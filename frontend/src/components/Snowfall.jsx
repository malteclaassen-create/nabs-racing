import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useWinter } from "../hooks/useWinter.js";
import { useGraphics } from "../hooks/useGraphics.js";
import { useTheme } from "../hooks/useTheme.js";
import { flakeCount, snowOnPath } from "../utils/winter.mjs";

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

function makeFlake(width, height, anywhere) {
  const depth = Math.random(); // 0 far away, 1 close: bigger, faster, brighter
  return {
    x: Math.random() * width,
    y: anywhere ? Math.random() * height : -10 - Math.random() * 40,
    r: 0.8 + depth * 2.4,
    fall: 18 + depth * 42, // px per second
    sway: 6 + Math.random() * 14,
    phase: Math.random() * Math.PI * 2,
    spin: 0.4 + Math.random() * 0.8,
    alpha: 0.35 + depth * 0.5,
    depth,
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
    let width = 0;
    let height = 0;
    let flakes = [];
    let frame = 0;
    let last = 0;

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
    const mouse = { x: -9999, y: -9999 };
    const fine = window.matchMedia?.("(pointer: fine)").matches;
    const onMove = (e) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
    };
    const onLeave = () => {
      mouse.x = -9999;
      mouse.y = -9999;
    };
    const REACH = 90;

    const size = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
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
        f.y += (f.fall + f.vy) * dt - shift * (0.15 + f.depth * 0.35);
        f.x += (Math.sin(f.phase) * f.sway + wind * (0.5 + f.depth) + f.vx) * dt;
        // Out at the bottom (or the top, scrolling down): back in at the other
        // end. Out at a side: in at the other side, so a gust doesn't empty it.
        if (f.y > height + 10) Object.assign(f, makeFlake(width, height, false));
        else if (f.y < -40) f.y = height + 5;
        if (f.x < -20) f.x = width + 15;
        else if (f.x > width + 20) f.x = -15;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${tint}, ${theme === "dark" ? f.alpha : f.alpha * 0.8})`;
        ctx.fill();
      }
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
    window.addEventListener("resize", size);
    window.addEventListener("scroll", onScroll, { passive: true });
    if (fine) {
      window.addEventListener("pointermove", onMove, { passive: true });
      document.documentElement.addEventListener("pointerleave", onLeave);
    }
    document.addEventListener("visibilitychange", visibility);
    return () => {
      stop();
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
