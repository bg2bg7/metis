import { GradientNoise3D, quantile } from "../noise";
import type { ElevationFieldResult, MapScript, MapScriptContext } from "./index";

/**
 * Classic Civ-style Fractal map script:
 * - Organic, unpredictable landmasses generated purely from low-frequency domain-warped fBm
 *   and tectonic spines without forcing a fixed continent count.
 * - Produces varied snaky continents, inland seas, straits, and coastal islands (~58% water).
 */
export const fractalScript: MapScript = {
  id: "fractal",
  name: "Fractal",
  description: "Organic, unpredictable landmasses shaped by tectonic noise with varied seas and straits.",

  generateElevation(ctx: MapScriptContext): ElevationFieldResult {
    const { topology, params, rng } = ctx;
    const { width, height, wrapX } = topology;
    const count = width * height;

    const macroNoise = new GradientNoise3D(rng);
    const midNoise = new GradientNoise3D(rng);
    const ridgeNoise = new GradientNoise3D(rng);

    const elevation = new Float64Array(count);
    const ridge = new Float64Array(count);

    for (let row = 0; row < height; row++) {
      const ny = (row + 0.5) / height;
      const poleDist = Math.min(ny, 1 - ny);
      const polarMargin = poleDist < 0.08 ? (0.08 - poleDist) / 0.08 : 0;

      for (let col = 0; col < width; col++) {
        const nx = (col + 0.5) / width;
        const idx = row * width + col;

        const macro = macroNoise.domainWarpedFbm(nx, ny, 2.8, 2.1, wrapX, 0.11, 4, 2.1);
        const mid = midNoise.fbm(nx, ny, 6.2, 4.5, wrapX, 3, 2.0, 0.5, 4.7);
        const spine = ridgeNoise.ridged(nx, ny, 4.4, 3.2, wrapX, 4, 2.1, 0.5, 3.3);
        ridge[idx] = spine;

        let e = macro * 0.64 + mid * 0.24 + spine * 0.12;
        e -= polarMargin * 0.55;
        if (row === 0 || row === height - 1) {
          e = Math.min(e, 0.04);
        }
        elevation[idx] = Math.max(0, Math.min(1, e));
      }
    }

    const targetWaterFraction =
      params.seaLevel === "low" ? 0.52 : params.seaLevel === "high" ? 0.64 : 0.58;
    const seaLevel = quantile(elevation, targetWaterFraction);

    return {
      elevation,
      ridge,
      seaLevel,
      allowOuterOcean: true,
    };
  },
};
