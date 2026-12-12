// The NABS-25, the league's low-poly formula car (public/models/nabs-25), for
// the live map's 3D view and the telemetry replay. In metres, nose along +X,
// tyres touching y = 0, centred on the car. Its material "Team" takes the
// team's colour; everything else keeps the model's own.
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export const FORMULA_PAINT = "Team";

let formula25 = null;
// Loaded once and shared; a failed load is asked again next time.
export function loadFormula25() {
  formula25 ??= new GLTFLoader()
    .loadAsync("/models/nabs-25/nabs-25.glb")
    .then((gltf) => gltf.scene)
    .catch((err) => {
      formula25 = null;
      throw err;
    });
  return formula25;
}
