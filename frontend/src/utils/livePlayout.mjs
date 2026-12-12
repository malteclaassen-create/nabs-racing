// The live map's playback clock, shared by the 2D map (components/
// LiveTrackMap.jsx) and its 3D view (utils/liveScene3d.js): both play the
// position fast-lane back on the server's clock, the same distance behind it.
//
// PLAYBACK for the fast-lane. Every reading carries the moment the backend got
// it (frame `t` minus the row's age), so the map plays the cars back on the
// SERVER's clock, a little behind it, instead of moving them when a frame
// happens to arrive. The server sends as evenly as a metronome (700/200ms,
// measured), but a phone's network does not deliver that way: it holds frames
// for half a second and hands them over in a bunch. Moved on arrival, every
// car stood still for that half second at once and then sprinted; played back
// from a buffer, they keep rolling at their real speed through anything
// shorter than the delay.
//
// The delay is measured, not fixed. A car can only be drawn between two of its
// readings, so the playback must stay behind its newest one until the next
// arrives: the delay needed is how long after a car's PREVIOUS reading the
// next one reached this page. That sums everything on the way — the race
// server's own pace, the wait for the backend's next frame (longer when its
// timer runs late), the network. The longest of those over the last
// PLAYOUT_WINDOW frames, plus a margin, is the delay. A steady connection plays
// ~0.5s behind, a jumpy one up to three seconds. Three, not one: on 2026-12-11
// the backend's own connection to the race server stalled for one to four
// seconds at a time all through a qualifying, and with the delay capped at a
// second every car stood still and then jumped. It changes gently
// (PLAYOUT_SLOW / PLAYOUT_FAST), so the cars run a few per cent slow or fast
// for a while rather than jumping when it does. The first hiccup on a smooth
// connection is still seen once; after that the buffer has grown to cover it.
export const PLAYOUT_WINDOW = 150; // frames, ~30s at 200ms
export const PLAYOUT_MARGIN_MS = 80;
export const PLAYOUT_MAX_MS = 3000;
// Two readings of a car this far apart, on the race server's clock, mean it
// was away (garage, a dropped subscription), not late: its gap says nothing
// about the connection, and the car starts over instead of gliding across.
// Above the pauses a stalled connection makes, which the backend hands over
// with every reading in between (or, from an older backend, only the newest).
export const PLAYOUT_AWAY_MS = 5000;
export const PLAYOUT_SLOW = 0.15; // the delay grows by at most this share of real time
export const PLAYOUT_FAST = 0.05; // …and shrinks by at most this

// A frame arrived: what it says about this connection. Both clocks are mixed
// in every number here (page time minus server time), which is fine: only
// differences between them are ever used, and the lag below is one of them.
// `need` is the frame's longest wait between a car's previous reading (server
// time) and this arrival (page time), or null when no car in it had one.
export function notePlayout(pc, t, arrival, need) {
  pc.frames.push([arrival - t, need ?? arrival - t]);
  if (pc.frames.length > PLAYOUT_WINDOW) pc.frames.shift();
  let lo = Infinity;
  let hi = -Infinity;
  for (const [transit, wait] of pc.frames) {
    if (transit < lo) lo = transit;
    if (wait > hi) hi = wait;
  }
  // page time minus this = the server time to show
  pc.target = Math.min(lo + PLAYOUT_MAX_MS, hi + PLAYOUT_MARGIN_MS);
  pc.lag ??= pc.target;
}

// Ease the playback lag towards its target; called once per animation frame.
export function stepPlayout(pc, dt) {
  if (pc.lag == null) return;
  const d = pc.target - pc.lag;
  pc.lag += d > 0 ? Math.min(d, dt * PLAYOUT_SLOW) : Math.max(d, -dt * PLAYOUT_FAST);
}

// The 3D view's chase camera rides along with one car, and a car that stands
// still and then jumps a hundred metres is far worse seen from behind it than
// as a dot on the map. So there the playback never runs past the newest
// reading of the field (`newest`, server time): when the readings stop
// coming, the delay grows by itself so the cars wait where they are, and once
// the readings are back they carry on from there and the delay eases back as
// above. Not past PLAYOUT_MAX_MS beyond the quickest delivery, so a field that
// sends nothing for a long time (everybody in the garage) does not leave the
// playback minutes behind when they drive off.
export function holdPlayout(pc, now, newest) {
  if (pc.lag == null || newest == null || now - pc.lag <= newest) return;
  let lo = Infinity;
  for (const [transit] of pc.frames) if (transit < lo) lo = transit;
  pc.lag = Math.min(now - newest, lo + PLAYOUT_MAX_MS);
}
