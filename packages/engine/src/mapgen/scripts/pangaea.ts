import { hexNeighbors, hexToIndex } from "@metis/shared";
import { GradientNoise3D, quantile } from "../noise";
import type { ElevationFieldResult, MapScript, MapScriptContext } from "./index";

/**
 * Classic Civ-style Pangaea map script:
 * - One cohesive supercontinent centered along a random horizontal phase (seamless X-wrap).
 * - Navigable outer & polar ocean margins with organic bays, peninsulas, and optional coastal islands.
 * - Tectonic ridged multifractal mountain spines running through the continental interior.
 * - Automatic land-bridge repair if random noise accidentally splits the primary landmass.
 */
export const pangaeaScript: MapScript = {
  id: "pangaea",
  name: "Pangaea",
  description: "Single cohesive supercontinent with natural bays, mountain spines, and navigable outer ocean.",

  generateElevation(ctx: MapScriptContext): ElevationFieldResult {
    const { topology, params, rng } = ctx;
    const { width, height, wrapX } = topology;
    const count = width * height;

    const elevNoise = new GradientNoise3D(rng);
    const ridgeNoise = new GradientNoise3D(rng);
    const detailNoise = new GradientNoise3D(rng);

    // Random horizontal phase so the continent center isn't always at col = width/2
    const phaseX = rng.next();
    const tiltY = (rng.next() - 0.5) * 0.1;

    // Slight aspect elongation so the supercontinent fills the wide map naturally
    const rx = 0.42 + (rng.next() - 0.5) * 0.05;
    const ry = 0.40 + (rng.next() - 0.5) * 0.04;

    const elevation = new Float64Array(count);
    const ridge = new Float64Array(count);

    for (let row = 0; row < height; row++) {
      const ny = (row + 0.5) / height;
      // Polar falloff guarantees navigable polar seas at top/bottom rows
      const poleDist = Math.min(ny, 1 - ny);
      const polarMargin = poleDist < 0.09 ? (0.09 - poleDist) / 0.09 : 0;

      for (let col = 0; col < width; col++) {
        const nx = (col + 0.5) / width;
        const idx = row * width + col;

        // Shortest wrapped distance to continental center
        let dx = Math.abs(nx - phaseX);
        if (wrapX && dx > 0.5) dx = 1 - dx;
        const dy = Math.abs(ny - (0.5 + tiltY));

        // Domain-warped elliptical continental distance
        const warpAngle = detailNoise.sampleMap(nx, ny, 3.0, 2.2, wrapX, 1.7) * 0.12;
        const warpY = detailNoise.sampleMap(nx, ny, 3.0, 2.2, wrapX, 4.9) * 0.1;
        const wdx = Math.max(0, dx + warpAngle);
        const wdy = Math.max(0, dy + warpY);
        const radial = Math.sqrt((wdx / rx) ** 2 + (wdy / ry) ** 2);

        // Smooth continental shelf mask: 1.0 in core, tapering to 0 in outer ocean
        const continentMask = Math.max(0, 1 - Math.pow(radial, 1.85));

        // Domain-warped fBm for organic coastlines, bays, peninsulas, and coastal islands
        const coastFbm = elevNoise.domainWarpedFbm(nx, ny, 4.5, 3.5, wrapX, 0.075, 4, 0.5);
        const fineDetail = detailNoise.fbm(nx, ny, 9.0, 6.5, wrapX, 3, 2.0, 0.5, 2.3);

        // Tectonic ridged multifractal spines
        const spine = ridgeNoise.ridged(nx, ny, 4.2, 3.2, wrapX, 4, 2.1, 0.5, 3.1);
        ridge[idx] = spine;

        let e = continentMask * 0.62 + coastFbm * 0.28 + fineDetail * 0.1;
        // Boost interior highlands along tectonic ridges
        if (continentMask > 0.22) {
          e += spine * 0.14 * Math.min(1, (continentMask - 0.22) * 2.2);
        }
        // Carve polar margins so ships can sail around poles & avoid wall-of-land at rows 0 / H-1
        e -= polarMargin * 0.55;
        if (row === 0 || row === height - 1) {
          e = Math.min(e, 0.05);
        }

        elevation[idx] = Math.max(0, Math.min(1, e));
      }
    }

    // Calibrate seaLevel dynamically via quantile targeting
    const targetWaterFraction =
      params.seaLevel === "low" ? 0.40 : params.seaLevel === "high" ? 0.56 : 0.48;
    const seaLevel = quantile(elevation, targetWaterFraction);

    // Ensure main supercontinent coherence: if a secondary large landmass got detached by a narrow strait,
    // raise a small land bridge across the narrowest gap so Pangaea remains one primary continent.
    enforcePangaeaConnectivity(elevation, seaLevel, topology);

    return {
      elevation,
      ridge,
      seaLevel,
      allowOuterOcean: true,
    };
  },
};

function enforcePangaeaConnectivity(
  elevation: Float64Array,
  seaLevel: number,
  topology: MapScriptContext["topology"],
): void {
  const { width, height } = topology;
  const count = width * height;
  const comp = new Int32Array(count);
  const compSizes: number[] = [0];
  let nextId = 1;

  for (let i = 0; i < count; i++) {
    if (elevation[i]! < seaLevel || comp[i] !== 0) continue;
    const id = nextId++;
    const queue: number[] = [i];
    comp[i] = id;
    let size = 0;
    while (queue.length > 0) {
      const cur = queue.pop()!;
      size++;
      const col = cur % width;
      const row = Math.floor(cur / width);
      for (const n of hexNeighbors({ col, row }, topology)) {
        const ni = hexToIndex(n, topology);
        if (elevation[ni]! >= seaLevel && comp[ni] === 0) {
          comp[ni] = id;
          queue.push(ni);
        }
      }
    }
    compSizes.push(size);
  }

  if (nextId <= 2) return; // Already 0 or 1 landmass

  // Find primary landmass
  let primaryId = 1;
  let totalLand = 0;
  for (let id = 1; id < compSizes.length; id++) {
    totalLand += compSizes[id]!;
    if (compSizes[id]! > compSizes[primaryId]!) primaryId = id;
  }

  // If primary landmass already holds >= 84% of land, coastal islands are desirable
  if (compSizes[primaryId]! / Math.max(1, totalLand) >= 0.84) return;

  // Connect any secondary landmass with >= 8% of total land by raising a thin isthmus to primary
  for (let id = 1; id < compSizes.length; id++) {
    if (id === primaryId) continue;
    if (compSizes[id]! / Math.max(1, totalLand) < 0.08) continue;

    // Multi-source BFS from primaryId to find shortest water path to `id`
    const dist = new Int32Array(count).fill(-1);
    const parent = new Int32Array(count).fill(-1);
    const q: number[] = [];
    for (let i = 0; i < count; i++) {
      if (comp[i] === primaryId) {
        dist[i] = 0;
        q.push(i);
      }
    }
    let head = 0;
    let targetIdx = -1;
    while (head < q.length) {
      const cur = q[head++]!;
      const col = cur % width;
      const row = Math.floor(cur / width);
      for (const n of hexNeighbors({ col, row }, topology)) {
        const ni = hexToIndex(n, topology);
        if (dist[ni] !== -1) continue;
        // Avoid bridging through extreme pole rows
        if (n.row === 0 || n.row === height - 1) continue;
        dist[ni] = dist[cur]! + 1;
        parent[ni] = cur;
        if (comp[ni] === id) {
          targetIdx = ni;
          break;
        }
        q.push(ni);
      }
      if (targetIdx !== -1) break;
    }

    if (targetIdx !== -1 && dist[targetIdx]! <= 6) {
      let cur = parent[targetIdx]!;
      while (cur !== -1 && comp[cur] !== primaryId) {
        elevation[cur] = Math.max(elevation[cur]!, seaLevel + 0.06);
        comp[cur] = primaryId;
        cur = parent[cur]!;
      }
    }
  }
}
