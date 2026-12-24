import { useState } from "react";
import { logoOf } from "./roadRace.mjs";

// A team's logo on a light plate, because some of them are black. Teams without
// one get nothing: their name is always next to it.
export function RoadLogo({ team, size = 28 }) {
  const [bad, setBad] = useState(null);
  const src = logoOf(team);
  if (!src || bad === src) return null;
  return (
    <span className="inline-flex shrink-0 items-center justify-center rounded-md bg-white ring-1 ring-black/10" style={{ width: size * 1.35, height: size, padding: Math.max(2, size * 0.1) }}>
      <img src={src} alt="" className="max-h-full max-w-full object-contain" loading="lazy" onError={() => setBad(src)} />
    </span>
  );
}
