import {
  centeredAxialToOffset,
  type HexCoord,
  hexDistance,
  hexNeighbors,
  hexToIndex,
  hexToPolar,
  isInsideHexWorld,
  type MapTopology,
} from "@metis/shared";
import { GradientNoise3D, quantileInHex } from "../noise";
import type { ElevationFieldResult, MapScript, MapScriptContext } from "./index";

/**
 * Hex-native Pangaea map script:
 * - Single cohesive supercontinent centered at a random playable hex (on `hex_wrap`,
 *   seamlessly wraps across any of the 6 edges; on `hex_ice_wall`, centered near the warm core
 *   with a navigable polar sea before the outer ice wall).
 * - Domain-warped hex-periodic / hex-plane coastlines, bays, peninsulas, and tectonic ridges.
 * - Automatic land-bridge repair if random noise detaches a secondary major landmass.
 */
export const pangaeaScript: MapScript = {
  id: "pangaea",
  name: "Pangaea",
  description: "Single cohesive supercontinent with natural bays, mountain spines, and navigable outer ocean.",

  generateElevation(ctx: MapScriptContext): ElevationFieldResult {
    const { topology, params, rng } = ctx;
    const { width, height, hexRadius, hexWrap } = topology;
    const count = width * height;

    const elevNoise = new GradientNoise3D(rng);
    const ridgeNoise = new GradientNoise3D(rng);
    const detailNoise = new GradientNoise3D(rng);

    // Pick a deterministic continental center:
    // - hex_wrap — arbitrary playable hex (torus has no privileged center)
    // - hex_ice_wall: slight offset around the warm center (<= 18% of R)
    let center: HexCoord = { col: hexRadius, row: hexRadius };
    if (hexWrap) {
      for (let tries = 0; tries < 32; tries++) {
        const q = rng.nextInt(-hexRadius, hexRadius);
        const r = rng.nextInt(-hexRadius, hexRadius);
        if (Math.abs(q) + Math.abs(r) + Math.abs(-q - r) <= 2 * hexRadius) {
          center = centeredAxialToOffset({ q, r }, hexRadius);
          break;
        }
      }
    } else {
      const maxOff = Math.max(1, Math.floor(hexRadius * 0.18));
      const q = rng.nextInt(-maxOff, maxOff);
      const r = rng.nextInt(-maxOff, maxOff);
      const cand = centeredAxialToOffset({ q, r }, hexRadius);
      if (isInsideHexWorld(cand, topology)) center = cand;
    }

    // Continental radius fraction (slightly elongated along a random axis via angular modulation)
    const baseRadius = 0.72 + (rng.next() - 0.5) * 0.08;
    const axisAngle = rng.next() * Math.PI * 2;
    const elongation = 0.12 + rng.next() * 0.08;

    const elevation = new Float64Array(count);
    const ridge = new Float64Array(count);

    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const c = { col, row };
        if (!isInsideHexWorld(c, topology)) continue;
        const idx = row * width + col;
        const polar = hexToPolar(c, topology);

        // Wrapped hex distance to continental center normalized by R
        const distNorm = hexDistance(c, center, topology) / Math.max(1, hexRadius);
        const warp = detailNoise.sampleHex(c, topology, 3.0, 1.7) * 0.16;
        const aniso = 1 + elongation * Math.cos(2 * (polar.angle - axisAngle));
        const radial = Math.max(0, (distNorm + warp) / (baseRadius * aniso));

        // Smooth continental shelf mask: 1.0 in core, tapering to 0 in outer ocean
        const continentMask = Math.max(0, 1 - radial ** 1.85);

        // Organic coastlines, bays, peninsulas, and tectonic spines
        const coastFbm = elevNoise.domainWarpedFbmHex(c, topology, 4.0, 0.075, 4, 0.5);
        const fineDetail = detailNoise.fbmHex(c, topology, 8.0, 3, 2.0, 0.5, 2.3);
        const spine = ridgeNoise.ridgedHex(c, topology, 4.0, 4, 2.0, 0.5, 3.1);
        ridge[idx] = spine;

        let e = continentMask * 0.62 + coastFbm * 0.28 + fineDetail * 0.1;
        if (continentMask > 0.22) {
          e += spine * 0.14 * Math.min(1, (continentMask - 0.22) * 2.2);
        }

        // On hex_ice_wall, carve a navigable polar sea before the outer ice wall
        if (!hexWrap && polar.normRadius > 0.84) {
          const iceFalloff = (polar.normRadius - 0.84) / 0.16;
          e -= iceFalloff * 0.58;
        }

        elevation[idx] = Math.max(0, Math.min(1, e));
      }
    }

    const targetWaterFraction = params.seaLevel === "low" ? 0.4 : params.seaLevel === "high" ? 0.56 : 0.48;
    const seaLevel = quantileInHex(elevation, topology, targetWaterFraction);

    enforcePangaeaConnectivity(elevation, seaLevel, topology);

    return {
      elevation,
      ridge,
      seaLevel,
      allowOuterOcean: true,
    };
  },
};

function enforcePangaeaConnectivity(elevation: Float64Array, seaLevel: number, topology: MapTopology): void {
  const { width, height, hexRadius, hexWrap } = topology;
  const count = width * height;
  const comp = new Int32Array(count);
  const compSizes: number[] = [0];
  let nextId = 1;

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const c = { col, row };
      if (!isInsideHexWorld(c, topology)) continue;
      if (!hexWrap && hexToPolar(c, topology).hexDist >= hexRadius) continue;
      const i = row * width + col;
      if (elevation[i]! < seaLevel || comp[i] !== 0) continue;
      const id = nextId++;
      const queue: number[] = [i];
      comp[i] = id;
      let size = 0;
      while (queue.length > 0) {
        const cur = queue.pop()!;
        size++;
        const cc = { col: cur % width, row: Math.floor(cur / width) };
        for (const n of hexNeighbors(cc, topology)) {
          if (!hexWrap && hexToPolar(n, topology).hexDist >= hexRadius) continue;
          const ni = hexToIndex(n, topology);
          if (elevation[ni]! >= seaLevel && comp[ni] === 0) {
            comp[ni] = id;
            queue.push(ni);
          }
        }
      }
      compSizes.push(size);
    }
  }

  if (nextId <= 2) return;

  let primaryId = 1;
  let totalLand = 0;
  for (let id = 1; id < compSizes.length; id++) {
    totalLand += compSizes[id]!;
    if (compSizes[id]! > compSizes[primaryId]!) primaryId = id;
  }

  if (compSizes[primaryId]! / Math.max(1, totalLand) >= 0.84) return;

  for (let id = 1; id < compSizes.length; id++) {
    if (id === primaryId) continue;
    if (compSizes[id]! / Math.max(1, totalLand) < 0.08) continue;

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
      const cc = { col: cur % width, row: Math.floor(cur / width) };
      for (const n of hexNeighbors(cc, topology)) {
        if (!hexWrap && hexToPolar(n, topology).hexDist >= hexRadius - 1) continue;
        const ni = hexToIndex(n, topology);
        if (dist[ni] !== -1) continue;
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
