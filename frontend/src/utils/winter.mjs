// Winter on the site: snow falling over the pages and frost on the menu bar.
//
// Only in the winter weeks, 1 December to 6 January, by the visitor's own
// calendar. Nobody has to switch it on or remember to take it down: on
// 7 January it is simply gone, and on 1 December it is back.

// Is `date` inside the winter weeks? Months count from 0 (11 = December).
export function isWinterTime(date = new Date()) {
  const month = date.getMonth();
  const day = date.getDate();
  if (month === 11) return true;
  if (month === 0) return day <= 6;
  return false;
}

// Pages where no snow falls. The live page carries the 3D track map and is
// left open through a whole race, so it gets nothing that costs frames or sits
// in front of the timing. The frost on the menu bar stays, it costs nothing.
export function snowOnPath(pathname = "/") {
  const rest = pathname.replace(/^\/s\/[^/]+/, "") || "/";
  return !/^\/(live|cockpit)(\/|$)/.test(rest);
}

// How many flakes for a window of this size: one per patch of screen, so a
// phone gets a light sprinkle and a wide screen the same density, never more
// than 90 at once.
export function flakeCount(width, height) {
  const count = Math.round((width * height) / 16000);
  return Math.max(12, Math.min(width < 640 ? 35 : 90, count));
}
