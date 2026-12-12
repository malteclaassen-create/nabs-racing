import { useEffect, useState } from "react";
import { api } from "../api/client.js";

// The circuit's AI line for the real map, fetched once per track (the map
// version changes with the track): [x, z] points in world metres from the
// start line. undefined while it is being asked, null when the race server
// does not publish the track's AI line (and with no map version at all), so
// the 3D view can wait for the answer instead of building twice.
export function useTrackLine(ver, server) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (ver == null) return undefined;
    let active = true;
    api
      .liveTrackLine(server, ver)
      .then((res) => (Array.isArray(res?.line) && res.line.length >= 3 ? res.line : null))
      .catch(() => null)
      .then((line) => {
        if (active) setResult({ ver, server, line });
      });
    return () => {
      active = false;
    };
  }, [ver, server]);
  if (ver == null) return null;
  return result?.ver === ver && result.server === server ? result.line : undefined;
}
