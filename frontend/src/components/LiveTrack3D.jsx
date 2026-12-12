import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client.js";

// The live map's 3D view, in the map card in place of the 2D map (the 2D/3D
// switch under the map, LiveTrackMap.jsx). The scene itself (three.js, the
// NABS-25 model) is loaded only when somebody turns this on; see
// utils/liveScene3d.js for how the cars are placed and played back.
//
// The cars are the 2D map's: the board decides which are out, the position
// fast-lane (`onPositions`) where they are. The followed car is the page's
// (`chosen`, the same one a click on a name or a car picks), and a click on a
// car here picks it the same way (`onPick`).
//
// The road is the circuit's two edges from the backend (`road=1`), counted
// from the start line like the race server counts the lap. Without them the
// road is the AI line at a standard width, and without that the stylised
// outline, where only the lap progress places a car.
export default function LiveTrack3D({ cars, boardTime, match, map, server, line, outline, chosen, onPick, onPositions, onFail, demo, className, rotateRatio, sectorLines = null, view = "chase", fill = false, rankOf = null, onReady = null, revealMs = 450 }) {
  const stage = useRef(null);
  const viewer = useRef(null);
  const latest = useRef(null);
  const ver = map ? map.ver ?? 0 : null;
  // undefined while asked, null when the track has no edges on file.
  const [roadOf, setRoadOf] = useState(null);
  const road = ver == null || demo ? null : roadOf?.key === `${server}:${ver}` ? roadOf.road : undefined;
  useEffect(() => {
    if (ver == null || demo) return undefined;
    let active = true;
    const key = `${server}:${ver}`;
    api
      .liveTrackLine(server, ver, true)
      .then((res) => {
        const track = res?.road?.track;
        return track?.left?.length >= 3 && track.left.length === track.right?.length ? res.road : null;
      })
      .catch(() => null)
      .then((found) => {
        if (active) setRoadOf({ key, road: found });
      });
    return () => {
      active = false;
    };
  }, [server, ver, demo]);

  // Only the cars out on track, the ones Driving Now lists. A car parked in
  // its garage is still on the server's list (the 2D map shows it faded in
  // the pit lane), but in 3D it stood on the pit straight as if it were
  // driving, with a tag over it.
  const drivers = useMemo(
    () =>
      cars.filter((car) => car.onTrack).map((car) => {
        const member = match?.(car);
        const name = member?.nabsName || car.name || "?";
        return {
          guid: car.guid,
          color: member?.teamColor || "#b1c2d8",
          code: car.isSafetyCar ? "SC" : name.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 3).toUpperCase(),
          rank: rankOf ? rankOf(car) : car.isSafetyCar ? "SC" : car.racePosition ?? car.position ?? "–",
          pos: car.pos,
          spline: car.spline,
          pit: car.inPits,
        };
      }),
    [cars, match, rankOf]
  );
  const follow = chosen?.guid ?? null;
  useEffect(() => {
    latest.current = { drivers, follow, boardTime };
    viewer.current?.update(drivers, follow, boardTime, performance.now());
  }, [drivers, follow, boardTime]);

  // The fast-lane goes straight into the scene, no React render per frame.
  useEffect(() => {
    if (!onPositions) return undefined;
    return onPositions((rows, t, arrival) => viewer.current?.push(rows, t, arrival));
  }, [onPositions]);

  // The camera (chase, tv, heli) changes in the running scene, which flies
  // over to it; the scene is built with whichever is on at the time.
  const viewNow = useRef(view);
  useEffect(() => {
    viewNow.current = view;
    viewer.current?.setMode(view);
  }, [view]);
  const [lineA, lineB] = Array.isArray(sectorLines) ? sectorLines : [];

  // The way in from the 2D map (liveScene3d's intro): the 2D map stays on
  // screen while this loads behind it, `onReady` once the first picture is
  // drawn (or there is nothing to draw, or it failed: then the message has to
  // be seen), and the scene starts from what the 2D map shows, from straight
  // above, in its frame and turned the same way.
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  const box0 = (outline?.box || "0 0 100 100").split(/\s+/).map(Number);
  const mapW = map?.width || box0[2];
  const mapH = map?.height || box0[3];
  // Both 2D maps lay a tall circuit on its side, the real one by its picture,
  // the drawn one by its outline's box.
  const rotated = mapH / mapW > (rotateRatio ?? Infinity);
  const frame = useMemo(() => {
    if (map && !map.affine && Number.isFinite(map.scaleFactor)) {
      const pad = map.padding || 0;
      const world = (px, py) => [(px - pad) * map.scaleFactor - (map.xOffset || 0), (py - pad) * map.scaleFactor - (map.zOffset || 0)];
      return [...world(0, 0), ...world(mapW, mapH)];
    }
    if (!map && outline?.box) return [box0[0], box0[1], box0[0] + box0[2], box0[1] + box0[3]];
    return null;
    // box0 is read from outline.box, which is in the deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, outline?.box, mapW, mapH]);
  const frameKey = frame ? frame.join(",") : "";

  const [status, setStatus] = useState("loading"); // loading | ready | failed
  const path = outline?.path || null;
  // Wait for whatever is still being asked (the road, the line) so the scene
  // is built once, not once per answer.
  const waiting = road === undefined || (!road && line === undefined);
  const centre = road ? null : line || null;
  const nothing = !waiting && !road && !centre && !path;
  useEffect(() => {
    if (waiting || nothing) return undefined;
    let active = true;
    setStatus("loading");
    import("../utils/liveScene3d.js")
      .then(async (module) => {
        const template = await module.loadFormula25();
        if (!active) return;
        viewer.current = module.createScene(stage.current, template, centre, path, onPick, road, () => {
          if (active) setStatus("failed");
        }, {
          sectorLines: lineA != null && lineB != null ? [lineA, lineB] : null,
          mode: viewNow.current,
          intro: { frame: frameKey ? frameKey.split(",").map(Number) : null, rotated },
        });
        const now = latest.current;
        if (now) viewer.current.update(now.drivers, now.follow, now.boardTime, performance.now());
        setStatus("ready");
        // Two frames: the first picture is drawn before the 2D map goes.
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (!active) return;
          readyRef.current?.();
          // The swing starts as the 2D map has faded into the view from above.
          setTimeout(() => active && viewer.current?.playIntro(), revealMs);
        }));
      })
      .catch(() => {
        if (!active) return;
        setStatus("failed");
        readyRef.current?.();
      });
    return () => {
      active = false;
      viewer.current?.dispose();
      viewer.current = null;
    };
  }, [waiting, nothing, centre, path, road, onPick, lineA, lineB, frameKey, rotated, revealMs]);

  // Nothing to draw, or the graphics driver gave up: shown at once, so the
  // message is seen.
  useEffect(() => {
    if (nothing || status === "failed") readyRef.current?.();
  }, [nothing, status]);

  // Exactly the box of the 2D map it replaces: the same intrinsic size and
  // height cap, so switching does not move the page.
  const box = (outline?.box || "0 0 100 100").split(/\s+/).map(Number);
  const w = map?.width || box[2];
  const h = map?.height || box[3];
  const estimated = !waiting && (!(road || centre) || drivers.some((d) => !d.pit && !(Number.isFinite(d.pos?.x) && Number.isFinite(d.pos?.z))));
  // `fill` (TV mode): the box is the frame the board gives the map, whatever
  // its shape, and the scene fills it; no sizer.
  return (
    <div
      className={`relative overflow-hidden rounded-xl ${fill ? "h-full w-full" : map ? className : ""}`}
      style={{ background: "radial-gradient(ellipse at 50% 35%, #22354d, #0a1120 85%)" }}
    >
      {!fill && (
        <svg
          aria-hidden="true"
          viewBox={h / w > rotateRatio ? `0 0 ${h} ${w}` : `0 0 ${w} ${h}`}
          className={map ? "mx-auto block h-auto max-h-[70vh] w-full" : className}
        />
      )}
      <div ref={stage} className="absolute inset-0 overflow-hidden" />
      {(nothing || status !== "ready") && (
        <div role="status" className="absolute inset-0 grid place-items-center p-4 text-center text-sm text-slate-300">
          {nothing ? (
            "No track to draw in 3D here."
          ) : status === "failed" ? (
            <span className="space-y-2">
              <span className="block">The 3D view does not work on this device.</span>
              {onFail && (
                <button type="button" onClick={onFail} className="rounded-lg border border-slate-500 px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-white hover:bg-white/10">
                  Back to 2D
                </button>
              )}
            </span>
          ) : (
            "Loading 3D view…"
          )}
        </div>
      )}
      {status === "ready" && (demo || estimated) && (
        <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-[#090f1d]/80 px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-slate-300">
          {demo ? "Demo · simulated positions" : "Positions estimated"}
        </span>
      )}
    </div>
  );
}
