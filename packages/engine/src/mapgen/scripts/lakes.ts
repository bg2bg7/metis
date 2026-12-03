import { hexToPolar, isInsideHexWorld } from "@metis/shared";
import { GradientNoise3D, quantileInHex } from "../noise";
import type { ElevationFieldResult, MapScript, MapScriptContext } from "./index";

/**
 * Hex-native Lakes map script:
 * - Wall-to-wall land punctuated by scattered freshwater lakes and occasional inland seas.
 * - Uses isotropic hex-periodic (hex_wrap) or hex-plane (hex_ice_wall) multi-scale basins.
 */
export const lakesScript: MapScript = {
  id: "lakes",
  name: "Lakes",
  description: "Wall-to-wall land punctuated by scattered freshwater lakes, inland seas, and rich river basins.",

  generateElevation(ctx: MapScriptContext): ElevationFieldResult {
    const { topology, params, rng } = ctx;
    const { width, height, hexRadius, hexWrap } = topology;
    const count = width * height;

    const basinNoise = new GradientNoise3D(rng);
    const fineBasinNoise = new GradientNoise3D(rng);
    const ridgeNoise = new GradientNoise3D(rng);

    const elevation = new Float64Array(count);
    const ridge = new Float64Array(count);

    // Scale lake frequency gently with hex radius so Huge maps have more lakes rather than giant oceans
    const scale = Math.max(4, Math.round(hexRadius / 3.5));

    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const c = { col, row };
        if (!isInsideHexWorld(c, topology)) continue;
        const idx = row * width + col;
        const polar = hexToPolar(c, topology);

        const macroBasin = basinNoise.domainWarpedFbmHex(c, topology, scale, 0.055, 3, 1.1);
        const microBasin = fineBasinNoise.fbmHex(c, topology, scale * 2, 3, 2.0, 0.5, 4.3);
        const spine = ridgeNoise.ridgedHex(c, topology, Math.max(3, Math.round(scale * 0.75)), 4, 2.0, 0.5, 7.7);

        ridge[idx] = spine;

        let e = macroBasin * 0.52 + microBasin * 0.26 + spine * 0.22;
        // On hex_ice_wall, gently lift the outer rim so land meets the polar ice wall cleanly
        if (!hexWrap && polar.normRadius > 0.88) {
          e += ((polar.normRadius - 0.88) / 0.12) * 0.18;
        }
        elevation[idx] = Math.max(0, Math.min(1, e));
      }
    }

    const targetWaterFraction = params.seaLevel === "low" ? 0.12 : params.seaLevel === "high" ? 0.27 : 0.19;
    const seaLevel = quantileInHex(elevation, topology, targetWaterFraction);

    return {
      elevation,
      ridge,
      seaLevel,
      allowOuterOcean: false,
    };
  },
};
