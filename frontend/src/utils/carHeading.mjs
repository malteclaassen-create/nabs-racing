// Work in the projected map plane (SVG positive Y is down). Keeping a continuous
// angle avoids a full turn when a driver crosses the -180° / +180° boundary.
export function headingTo(from, target) {
  if (!Number.isFinite(from)) return target;
  const delta = (target - from) % 360;
  return from + (delta > 180 ? delta - 360 : delta < -180 ? delta + 360 : delta);
}

export function travelHeading(a, b) {
  if (a.x === b.x && a.y === b.y) return undefined;
  return Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
}
