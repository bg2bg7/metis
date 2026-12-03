import { hexToPolar, isInsideHexWorld } from "@metis/shared";
import { GradientNoise3D, quantileInHex } from "../noise";
import type { ElevationFieldResult, MapScript, MapScriptContext } from "./index";

/**
 * Hex-native Archipelago map script:
 * - Scattered island chains and coastal archipelagos separated by navigable seas (~68% water).
 * - Multi-frequency hex-periodic (hex_wrap) or hex-plane (hex_ice_wall) island fields + volcanic arcs.
 */
export const archipelagoScript: MapScript = {
  id: "archipelago",
  name: "Archipelago",
  description: "Scattered island chains and coastal archipelagos where Seafaring and naval fleets shine.",

  generateElevation(ctx: MapScriptContext): ElevationFieldResult {
    const { topology, params, rng } = ctx;
    const { width, height, hexWrap } = topology;
    const count = width * height;

    const islandNoise = new GradientNoise3D(rng);
    const arcNoise = new GradientNoise3D(rng);
    const ridgeNoise = new GradientNoise3D(rng);
    const detailNoise = new GradientNoise3D(rng);

    const elevation = new Float64Array(count);
    const ridge = new Float64Array(count);

    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const c = { col, row };
        if (!isInsideHexWorld(c, topology)) continue;
        const idx = row * width + col;
        const polar = hexToPolar(c, topology);

        const islands = islandNoise.domainWarpedFbmHex(c, topology, 6.0, 0.055, 4, 1.4);
        const arcs = arcNoise.ridgedHex(c, topology, 4.0, 3, 2.0, 0.5, 5.2);
        const detail = detailNoise.fbmHex(c, topology, 10.0, 3, 2.0, 0.5, 2.9);
        const spine = ridgeNoise.ridgedHex(c, topology, 5.0, 4, 2.0, 0.5, 3.7);
        ridge[idx] = spine;

        let e = islands * 0.58 + arcs * 0.24 + detail * 0.18;
        if (!hexWrap && polar.normRadius > 0.86) {
          const iceFalloff = (polar.normRadius - 0.86) / 0.14;
          e -= iceFalloff * 0.55;
        }
        elevation[idx] = Math.max(0, Math.min(1, e));
      }
    }

    const targetWaterFraction = params.seaLevel === "low" ? 0.62 : params.seaLevel === "high" ? 0.74 : 0.68;
    const seaLevel = quantileInHex(elevation, topology, targetWaterFraction);

    return {
      elevation,
      ridge,
      seaLevel,
      allowOuterOcean: true,
    };
  },
};
