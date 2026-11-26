import { GradientNoise3D, quantile } from "../noise";
import type { ElevationFieldResult, MapScript, MapScriptContext } from "./index";

/**
 * Classic Civ-style Lakes map script:
 * - Wall-to-wall land (cylindrical X-wrap default, no outer ocean ring).
 * - Scattered small-to-medium freshwater lakes and occasional inland seas formed by
 *   multi-scale basin depressions.
 * - Tectonic mountain spines and highland divides separating lake basins and feeding rivers.
 */
export const lakesScript: MapScript = {
  id: "lakes",
  name: "Lakes",
  description: "Wall-to-wall land punctuated by scattered freshwater lakes, inland seas, and rich river basins.",

  generateElevation(ctx: MapScriptContext): ElevationFieldResult {
    const { topology, params, rng } = ctx;
    const { width, height, wrapX } = topology;
    const count = width * height;

    const basinNoise = new GradientNoise3D(rng);
    const fineBasinNoise = new GradientNoise3D(rng);
    const ridgeNoise = new GradientNoise3D(rng);

    const elevation = new Float64Array(count);
    const ridge = new Float64Array(count);

    // Scale lake frequency gently with map size so Huge maps have more lakes rather than giant oceans
    const scaleX = Math.max(5.5, width / 6.5);
    const scaleY = Math.max(4.0, height / 5.5);

    for (let row = 0; row < height; row++) {
      const ny = (row + 0.5) / height;
      // Gently lift extreme northern/southern edge rows so polar edges stay land/glacier rather than ocean bands
      const edgeDist = Math.min(ny, 1 - ny);
      const edgeLift = edgeDist < 0.07 ? ((0.07 - edgeDist) / 0.07) * 0.16 : 0;

      for (let col = 0; col < width; col++) {
        const nx = (col + 0.5) / width;
        const idx = row * width + col;

        // Medium-scale domain-warped depressions create scattered lakes & occasional inland seas
        const macroBasin = basinNoise.domainWarpedFbm(nx, ny, scaleX, scaleY, wrapX, 0.055, 3, 1.1);
        const microBasin = fineBasinNoise.fbm(nx, ny, scaleX * 1.9, scaleY * 1.9, wrapX, 3, 2.0, 0.5, 4.3);
        const spine = ridgeNoise.ridged(nx, ny, scaleX * 0.72, scaleY * 0.72, wrapX, 4, 2.1, 0.5, 7.7);

        ridge[idx] = spine;

        // Combine broad land elevation with basin hollows and highland ridges
        let e = macroBasin * 0.52 + microBasin * 0.26 + spine * 0.22 + edgeLift;
        // Keep map top/bottom rows landlocked
        if (row === 0 || row === height - 1) {
          e = Math.max(e, 0.58);
        }

        elevation[idx] = Math.max(0, Math.min(1, e));
      }
    }

    // Calibrate water quantile so Lakes stays predominantly land with meaningful water coverage
    const targetWaterFraction =
      params.seaLevel === "low" ? 0.12 : params.seaLevel === "high" ? 0.27 : 0.19;
    const seaLevel = quantile(elevation, targetWaterFraction);

    return {
      elevation,
      ridge,
      seaLevel,
      allowOuterOcean: false,
    };
  },
};
