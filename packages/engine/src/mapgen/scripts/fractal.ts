import { hexToPolar, isInsideHexWorld } from "@metis/shared";
import { GradientNoise3D, quantileInHex } from "../noise";
import type { ElevationFieldResult, MapScript, MapScriptContext } from "./index";

/**
 * Hex-native Fractal map script:
 * - Organic, unpredictable landmasses generated purely from low-frequency domain-warped
 *   hex-periodic (hex_wrap) or hex-plane (hex_ice_wall) fBm and tectonic spines.
 */
export const fractalScript: MapScript = {
  id: "fractal",
  name: "Fractal",
  description: "Organic, unpredictable landmasses shaped by tectonic noise with varied seas and straits.",

  generateElevation(ctx: MapScriptContext): ElevationFieldResult {
    const { topology, params, rng } = ctx;
    const { width, height, hexWrap } = topology;
    const count = width * height;

    const macroNoise = new GradientNoise3D(rng);
    const midNoise = new GradientNoise3D(rng);
    const ridgeNoise = new GradientNoise3D(rng);

    const elevation = new Float64Array(count);
    const ridge = new Float64Array(count);

    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const c = { col, row };
        if (!isInsideHexWorld(c, topology)) continue;
        const idx = row * width + col;
        const polar = hexToPolar(c, topology);

        const macro = macroNoise.domainWarpedFbmHex(c, topology, 3.0, 0.1, 4, 2.1);
        const mid = midNoise.fbmHex(c, topology, 6.0, 3, 2.0, 0.5, 4.7);
        const spine = ridgeNoise.ridgedHex(c, topology, 4.0, 4, 2.0, 0.5, 3.3);
        ridge[idx] = spine;

        let e = macro * 0.64 + mid * 0.24 + spine * 0.12;
        if (!hexWrap && polar.normRadius > 0.86) {
          const iceFalloff = (polar.normRadius - 0.86) / 0.14;
          e -= iceFalloff * 0.55;
        }
        elevation[idx] = Math.max(0, Math.min(1, e));
      }
    }

    const targetWaterFraction = params.seaLevel === "low" ? 0.52 : params.seaLevel === "high" ? 0.64 : 0.58;
    const seaLevel = quantileInHex(elevation, topology, targetWaterFraction);

    return {
      elevation,
      ridge,
      seaLevel,
      allowOuterOcean: true,
    };
  },
};
