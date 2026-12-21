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
      ctx.clearRect(0, 0, width, height);
      for (const f of flakes) {
        f.phase += f.spin * dt;
        f.y += f.fall * dt;
        f.x += Math.sin(f.phase) * f.sway * dt;
        if (f.y > height + 10 || f.x < -20 || f.x > width + 20) Object.assign(f, makeFlake(width, height, false));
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
    document.addEventListener("visibilitychange", visibility);
    return () => {
      stop();
      window.removeEventListener("resize", size);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [on, theme]);

  if (!on) return null;
  return <canvas ref={canvasRef} aria-hidden className="snowfall pointer-events-none fixed inset-0 z-20 h-full w-full" />;
}
