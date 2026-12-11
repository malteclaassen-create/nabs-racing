// When a car's telemetry reading was TAKEN on the race server, worked out from
// the readings themselves instead of from when they reached us.
//
// The race server sends every car like a metronome (every 200ms on nabs1, every
// 400ms on nabs2, measured), but our connection to it does not deliver that
// way: on 2026-12-11 it handed readings over in bunches, a second or two at a
// time, often several of one car within a few milliseconds. Stamped with their
// arrival, the map played those bunches as cars sprinting and then standing
// still. Counting the metronome back does not work either: the race server
// also drops readings now and then, and a count cannot tell.
//
// Each reading carries the car's position (metres) and velocity (m/s), and the
// time between two readings is simply the distance between them over the speed
// in between: measured during that race, within 1.5% of the real gap in nine
// pairs out of ten, missing readings included. So a reading is placed that far
// after the previous one, and never later than it arrived. The stretch is
// nudged up by a couple of per cent so the chain drifts towards the arrivals
// rather than away from them; where it reaches one, the arrival is the stamp.
//
// A car standing or crawling (pit box, grid) has no useful speed, and one that
// teleports (back to the pits) has no useful distance: those fall back to the
// race server's pace, still capped by the arrival.

const MIN_SPEED_MS = 3; // m/s; slower than this the distance says nothing
const FALLBACK_MS = 200; // the race server's pace, for a car without a speed
const MAX_STEP_MS = 5000; // a teleport or a long gap, not a drive
const STRETCH = 1.02;
// The previous stamp is older than this: the car was away (or the connection
// was gone and has come back). Start again from the arrival.
const AWAY_MS = 10000;

function speedOf(v) {
  return v ? Math.hypot(Number(v.X) || 0, Number(v.Z) || 0) : 0;
}

// `prev` is what this returned for the car's previous reading (or null), `live`
// the ET53 message, `now` when it arrived. Returns the state to keep, whose
// `at` is the reading's stamp.
export function stampReading(prev, live, now) {
  const pos = live?.Pos ? { x: Number(live.Pos.X) || 0, z: Number(live.Pos.Z) || 0 } : null;
  const speed = speedOf(live?.Velocity);
  if (!prev || !(now - prev.at < AWAY_MS)) return { at: now, pos, speed };
  let step = FALLBACK_MS;
  const v = (prev.speed + speed) / 2;
  if (pos && prev.pos && v >= MIN_SPEED_MS) {
    const d = Math.hypot(pos.x - prev.pos.x, pos.z - prev.pos.z);
    const s = (d / v) * 1000;
    if (s <= MAX_STEP_MS) step = s;
  }
  const at = Math.max(prev.at + 1, Math.min(now, prev.at + step * STRETCH));
  return { at, pos, speed };
}
