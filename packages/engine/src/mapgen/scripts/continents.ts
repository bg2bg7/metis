import { GradientNoise3D, quantile } from "../noise";
import type { ElevationFieldResult, MapScript, MapScriptContext } from "./index";

/**
 * Classic Civ-style Continents map script:
 * - Generates 2 major continents on Small/Medium maps (width < 60) or 3 major continents
 *   on Large/Huge maps (width >= 60), spaced around the cylindrical X-wrap seam.
 * - Carves navigable ocean channels between continents and around polar margins so
 *   early expansion stays regional while mid-game naval crossings & invasions shine.
 */
export const continentsScript: MapScript = {
  id: "continents",
  name: "Continents",
  description: "Two to three major continents separated by navigable oceans for mid-game naval contests.",

  generateElevation(ctx: MapScriptContext): ElevationFieldResult {
    const { topology, params, rng } = ctx;
    const { width, height, wrapX } = topology;
    const count = width * height;

    const elevNoise = new GradientNoise3D(rng);
    const ridgeNoise = new GradientNoise3D(rng);
    const detailNoise = new GradientNoise3D(rng);

    const numContinents = width >= 60 ? 3 : 2;
    const basePhase = rng.next();
    const centers: Array<{ cx: number; cy: number; rx: number; ry: number }> = [];
    for (let k = 0; k < numContinents; k++) {
      const cx = (basePhase + k / numContinents + (rng.next() - 0.5) * 0.05) % 1;
      const cy = 0.5 + (rng.next() - 0.5) * 0.14;
      const rx = (0.38 / numContinents) * 1.48 + (rng.next() - 0.5) * 0.025;
      const ry = 0.36 + (rng.next() - 0.5) * 0.04;
      centers.push({ cx: cx < 0 ? cx + 1 : cx, cy, rx, ry });
    }

    const elevation = new Float64Array(count);
    const ridge = new Float64Array(count);

    for (let row = 0; row < height; row++) {
      const ny = (row + 0.5) / height;
      const poleDist = Math.min(ny, 1 - ny);
      const polarMargin = poleDist < 0.09 ? (0.09 - poleDist) / 0.09 : 0;

      for (let col = 0; col < width; col++) {
        const nx = (col + 0.5) / width;
        const idx = row * width + col;

        const warpX = detailNoise.sampleMap(nx, ny, 3.2, 2.4, wrapX, 1.3) * 0.065;
        const warpY = detailNoise.sampleMap(nx, ny, 3.2, 2.4, wrapX, 4.1) * 0.08;

        // Evaluate strongest continental shelf mask across all major continents
        let bestMask = 0;
        let secondMask = 0;
        for (const c of centers) {
          let dx = Math.abs(nx - c.cx);
          if (wrapX && dx > 0.5) dx = 1 - dx;
          const dy = Math.abs(ny - c.cy);
          const wdx = Math.max(0, dx + warpX);
          const wdy = Math.max(0, dy + warpY);
          const radial = Math.sqrt((wdx / c.rx) ** 2 + (wdy / c.ry) ** 2);
          const m = Math.max(0, 1 - Math.pow(radial, 1.9));
          if (m > bestMask) {
            secondMask = bestMask;
            bestMask = m;
          } else if (m > secondMask) {
            secondMask = m;
          }
        }

        // Suppress mid-channel overlap so continents remain separated by navigable ocean
        const channelCarve = secondMask > 0.05 ? Math.min(0.45, secondMask * 1.6) : 0;
        const coastFbm = elevNoise.domainWarpedFbm(nx, ny, 4.8, 3.6, wrapX, 0.065, 4, 0.5);
        const fineDetail = detailNoise.fbm(nx, ny, 9.5, 7.0, wrapX, 3, 2.0, 0.5, 2.7);
        const spine = ridgeNoise.ridged(nx, ny, 4.5, 3.5, wrapX, 4, 2.1, 0.5, 3.4);
        ridge[idx] = spine;

        let e = bestMask * 0.64 + coastFbm * 0.26 + fineDetail * 0.1 - channelCarve;
        if (bestMask > 0.25) {
          e += spine * 0.14 * Math.min(1, (bestMask - 0.25) * 2.2);
        }
        e -= polarMargin * 0.55;
        if (row === 0 || row === height - 1) {
          e = Math.min(e, 0.04);
        }
        elevation[idx] = Math.max(0, Math.min(1, e));
      }
    }

    const targetWaterFraction =
      params.seaLevel === "low" ? 0.50 : params.seaLevel === "high" ? 0.62 : 0.56;
    const seaLevel = quantile(elevation, targetWaterFraction);

    return {
      elevation,
      ridge,
      seaLevel,
      allowOuterOcean: true,
    };
  },
};
