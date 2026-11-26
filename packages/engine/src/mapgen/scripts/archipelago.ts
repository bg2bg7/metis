import { GradientNoise3D, quantile } from "../noise";
import type { ElevationFieldResult, MapScript, MapScriptContext } from "./index";

/**
 * Classic Civ-style Archipelago map script:
 * - Scattered island chains and coastal archipelagos separated by navigable seas (~68% water).
 * - Uses multi-frequency domain-warped fBm + island-arc clusters so islands are large enough
 *   for 1-3 cities while keeping Seafaring traits and naval invasions central.
 */
export const archipelagoScript: MapScript = {
  id: "archipelago",
  name: "Archipelago",
  description: "Scattered island chains and coastal archipelagos where Seafaring and naval fleets shine.",

  generateElevation(ctx: MapScriptContext): ElevationFieldResult {
    const { topology, params, rng } = ctx;
    const { width, height, wrapX } = topology;
    const count = width * height;

    const islandNoise = new GradientNoise3D(rng);
    const arcNoise = new GradientNoise3D(rng);
    const ridgeNoise = new GradientNoise3D(rng);
    const detailNoise = new GradientNoise3D(rng);

    const elevation = new Float64Array(count);
    const ridge = new Float64Array(count);

    for (let row = 0; row < height; row++) {
      const ny = (row + 0.5) / height;
      const poleDist = Math.min(ny, 1 - ny);
      const polarMargin = poleDist < 0.08 ? (0.08 - poleDist) / 0.08 : 0;

      for (let col = 0; col < width; col++) {
        const nx = (col + 0.5) / width;
        const idx = row * width + col;

        // Higher-frequency domain-warped island field + volcanic island-arc chains
        const islands = islandNoise.domainWarpedFbm(nx, ny, 7.2, 5.2, wrapX, 0.055, 4, 1.4);
        const arcs = arcNoise.ridged(nx, ny, 4.0, 3.0, wrapX, 3, 2.0, 0.5, 5.2);
        const detail = detailNoise.fbm(nx, ny, 12.0, 8.5, wrapX, 3, 2.0, 0.5, 2.9);
        const spine = ridgeNoise.ridged(nx, ny, 5.8, 4.4, wrapX, 4, 2.1, 0.5, 3.7);
        ridge[idx] = spine;

        let e = islands * 0.58 + arcs * 0.24 + detail * 0.18;
        e -= polarMargin * 0.52;
        if (row === 0 || row === height - 1) {
          e = Math.min(e, 0.03);
        }
        elevation[idx] = Math.max(0, Math.min(1, e));
      }
    }

    const targetWaterFraction =
      params.seaLevel === "low" ? 0.62 : params.seaLevel === "high" ? 0.74 : 0.68;
    const seaLevel = quantile(elevation, targetWaterFraction);

    return {
      elevation,
      ridge,
      seaLevel,
      allowOuterOcean: true,
    };
  },
};
