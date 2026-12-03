import {
  centeredAxialToOffset,
  type HexCoord,
  hexDistance,
  hexToPolar,
  isInsideHexWorld,
  wrapCoord,
} from "@metis/shared";
import { GradientNoise3D, quantileInHex } from "../noise";
import type { ElevationFieldResult, MapScript, MapScriptContext } from "./index";

/**
 * Hex-native Continents map script:
 * - Generates 2 major continents on Small/Medium hex worlds (R < 30) or 3 major continents
 *   on Large/Huge hex worlds (R >= 30), spaced around polar rings (hex_ice_wall) or maximally
 *   separated on the 6-way Eisenstein hex-torus (hex_wrap).
 * - Enforces an organic navigable sea channel along warped Voronoi boundaries so continents
 *   reliably stay separated by ocean on both `hex_wrap` and `hex_ice_wall`.
 */
export const continentsScript: MapScript = {
  id: "continents",
  name: "Continents",
  description: "Two to three major continents separated by navigable oceans for mid-game naval contests.",

  generateElevation(ctx: MapScriptContext): ElevationFieldResult {
    const { topology, params, rng } = ctx;
    const { width, height, hexRadius, hexWrap } = topology;
    const count = width * height;

    const elevNoise = new GradientNoise3D(rng);
    const ridgeNoise = new GradientNoise3D(rng);
    const detailNoise = new GradientNoise3D(rng);

    const numContinents = hexRadius >= 30 ? 3 : 2;
    const baseAngle = rng.next() * Math.PI * 2;
    const centers: Array<{ coord: HexCoord; rad: number }> = [];

    if (hexWrap && numContinents === 2) {
      // Maximize pairwise wrapped distance (~R) on the Eisenstein hex-torus
      const q0 = rng.nextInt(-Math.floor(hexRadius * 0.35), Math.floor(hexRadius * 0.35));
      const r0 = rng.nextInt(-Math.floor(hexRadius * 0.35), Math.floor(hexRadius * 0.35));
      const c0 = wrapCoord(centeredAxialToOffset({ q: q0, r: r0 }, hexRadius), topology) ?? {
        col: hexRadius,
        row: hexRadius,
      };
      const halfDirs: readonly (readonly [number, number])[] = [
        [hexRadius, -Math.floor(hexRadius / 2)],
        [Math.floor(hexRadius / 2), Math.floor(hexRadius / 2)],
        [-Math.floor(hexRadius / 2), hexRadius],
      ];
      const [dq, dr] = halfDirs[rng.nextInt(0, halfDirs.length - 1)]!;
      const c1 = wrapCoord(centeredAxialToOffset({ q: q0 + dq, r: r0 + dr }, hexRadius), topology) ?? {
        col: hexRadius,
        row: hexRadius,
      };
      centers.push({ coord: c0, rad: 0.45 + (rng.next() - 0.5) * 0.04 });
      centers.push({ coord: c1, rad: 0.45 + (rng.next() - 0.5) * 0.04 });
    } else {
      const ringFrac = hexWrap ? 0.62 : 0.48;
      for (let k = 0; k < numContinents; k++) {
        const ang = baseAngle + (k * Math.PI * 2) / numContinents + (rng.next() - 0.5) * 0.2;
        const dist = hexRadius * (ringFrac + (rng.next() - 0.5) * 0.06);
        const hx = Math.cos(ang) * dist;
        const hy = Math.sin(ang) * dist;
        const q = Math.round(hx / (Math.sqrt(3) / 2));
        const r = Math.round(hy - 0.5 * q);
        const raw = centeredAxialToOffset({ q, r }, hexRadius);
        const coord = wrapCoord(raw, topology) ?? { col: hexRadius, row: hexRadius };
        const rad = (numContinents === 3 ? 0.4 : 0.46) + (rng.next() - 0.5) * 0.04;
        centers.push({ coord, rad });
      }
    }

    const elevation = new Float64Array(count);
    const ridge = new Float64Array(count);
    const channelMask = new Uint8Array(count);

    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const c = { col, row };
        if (!isInsideHexWorld(c, topology)) continue;
        const idx = row * width + col;
        const polar = hexToPolar(c, topology);

        const warp = detailNoise.sampleHex(c, topology, 3.0, 1.3) * 0.12;
        const seamWarp = detailNoise.sampleHex(c, topology, 3.5, 6.1) * 1.4;

        let bestMask = 0;
        let secondMask = 0;
        let d1 = Number.POSITIVE_INFINITY;
        let d2 = Number.POSITIVE_INFINITY;
        for (const ctr of centers) {
          const dRaw = hexDistance(c, ctr.coord, topology);
          if (dRaw < d1) {
            d2 = d1;
            d1 = dRaw;
          } else if (dRaw < d2) {
            d2 = dRaw;
          }
          const dNorm = dRaw / Math.max(1, hexRadius);
          const radial = Math.max(0, (dNorm + warp) / ctr.rad);
          const m = Math.max(0, 1 - radial ** 1.9);
          if (m > bestMask) {
            secondMask = bestMask;
            bestMask = m;
          } else if (m > secondMask) {
            secondMask = m;
          }
        }

        // Organic warped Voronoi strait between continent basins guarantees clean naval separation
        const voronoiGap = d2 - d1 + seamWarp;
        if (voronoiGap <= 1.6) {
          channelMask[idx] = 1;
        }
        const channelCarve = secondMask > 0.02 ? Math.min(0.62, secondMask * 2.2) : 0;
        const coastFbm = elevNoise.domainWarpedFbmHex(c, topology, 4.0, 0.065, 4, 0.5);
        const fineDetail = detailNoise.fbmHex(c, topology, 8.0, 3, 2.0, 0.5, 2.7);
        const spine = ridgeNoise.ridgedHex(c, topology, 4.0, 4, 2.0, 0.5, 3.4);
        ridge[idx] = spine;

        let e = bestMask * 0.64 + coastFbm * 0.26 + fineDetail * 0.1 - channelCarve;
        if (bestMask > 0.25) {
          e += spine * 0.14 * Math.min(1, (bestMask - 0.25) * 2.2);
        }
        if (channelMask[idx]) {
          e *= 0.22;
        }
        if (!hexWrap && polar.normRadius > 0.84) {
          const iceFalloff = (polar.normRadius - 0.84) / 0.16;
          e -= iceFalloff * 0.58;
        }
        elevation[idx] = Math.max(0, Math.min(1, e));
      }
    }

    const targetWaterFraction = params.seaLevel === "low" ? 0.5 : params.seaLevel === "high" ? 0.62 : 0.56;
    const seaLevel = quantileInHex(elevation, topology, targetWaterFraction);

    // Ensure no strait tile accidentally rises above seaLevel on low-sea-level presets
    for (let i = 0; i < count; i++) {
      if (channelMask[i] && elevation[i]! >= seaLevel) {
        elevation[i] = Math.max(0, seaLevel - 0.06);
      }
    }

    return {
      elevation,
      ridge,
      seaLevel,
      allowOuterOcean: true,
    };
  },
};
