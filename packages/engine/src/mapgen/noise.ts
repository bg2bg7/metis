import {
  type HexCoord,
  hexToEisensteinUV,
  hexToPlane,
  hexToPolar,
  isInsideHexWorld,
  type MapTopology,
  type SeededRng,
} from "@metis/shared";

const SQRT3 = Math.sqrt(3);
const INV_SQRT2 = Math.SQRT1_2;
const GRAD2: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [INV_SQRT2, INV_SQRT2],
  [-INV_SQRT2, INV_SQRT2],
  [INV_SQRT2, -INV_SQRT2],
  [-INV_SQRT2, -INV_SQRT2],
];

/**
 * Deterministic gradient noise built solely from `SeededRng` with native hexagonal world sampling:
 * - On `hex_wrap` (6-way Eisenstein hex-torus): 6-fold symmetric 2D periodic gradient noise in
 *   Eisenstein lattice coordinates `(u, v, w)`, guaranteeing C2 continuity across all 6 wrap edges
 *   with zero directional skew.
 * - On `hex_ice_wall` (bounded polar hexagon): isotropic 2D/3D Euclidean hex-plane gradient noise.
 */
export class GradientNoise3D {
  private readonly perm: Uint8Array;

  constructor(rng: SeededRng) {
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    // Deterministic Fisher-Yates shuffle using SeededRng
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      const tmp = p[i]!;
      p[i] = p[j]!;
      p[j] = tmp;
    }
    this.perm = new Uint8Array(512);
    for (let i = 0; i < 512; i++) {
      this.perm[i] = p[i & 255]!;
    }
  }

  private static fade(t: number): number {
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  private static lerp(a: number, b: number, t: number): number {
    return a + t * (b - a);
  }

  private static grad3(hash: number, x: number, y: number, z: number): number {
    const h = hash & 15;
    const u = h < 8 ? x : y;
    const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
    return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
  }

  private static grad2(hash: number, x: number, y: number): number {
    const g = GRAD2[hash & 7]!;
    return g[0] * x + g[1] * y;
  }

  /** Returns 3D gradient noise roughly in [-1, 1]. */
  noise3(x: number, y: number, z: number): number {
    const X = Math.floor(x) & 255;
    const Y = Math.floor(y) & 255;
    const Z = Math.floor(z) & 255;

    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const zf = z - Math.floor(z);

    const u = GradientNoise3D.fade(xf);
    const v = GradientNoise3D.fade(yf);
    const w = GradientNoise3D.fade(zf);

    const p = this.perm;
    const A = p[X]! + Y;
    const AA = p[A]! + Z;
    const AB = p[A + 1]! + Z;
    const B = p[X + 1]! + Y;
    const BA = p[B]! + Z;
    const BB = p[B + 1]! + Z;

    return GradientNoise3D.lerp(
      GradientNoise3D.lerp(
        GradientNoise3D.lerp(
          GradientNoise3D.grad3(p[AA]!, xf, yf, zf),
          GradientNoise3D.grad3(p[BA]!, xf - 1, yf, zf),
          u,
        ),
        GradientNoise3D.lerp(
          GradientNoise3D.grad3(p[AB]!, xf, yf - 1, zf),
          GradientNoise3D.grad3(p[BB]!, xf - 1, yf - 1, zf),
          u,
        ),
        v,
      ),
      GradientNoise3D.lerp(
        GradientNoise3D.lerp(
          GradientNoise3D.grad3(p[AA + 1]!, xf, yf, zf - 1),
          GradientNoise3D.grad3(p[BA + 1]!, xf - 1, yf, zf - 1),
          u,
        ),
        GradientNoise3D.lerp(
          GradientNoise3D.grad3(p[AB + 1]!, xf, yf - 1, zf - 1),
          GradientNoise3D.grad3(p[BB + 1]!, xf - 1, yf - 1, zf - 1),
          u,
        ),
        v,
      ),
      w,
    );
  }

  /**
   * 2D Perlin gradient noise periodic modulo integer `period` in both X and Y.
   * Returns values roughly in [-1, 1].
   */
  noise2Periodic(x: number, y: number, period: number, salt = 0): number {
    const P = Math.max(2, Math.floor(period));
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const xf = x - ix;
    const yf = y - iy;

    const X0 = ((ix % P) + P) % P;
    const Y0 = ((iy % P) + P) % P;
    const X1 = (X0 + 1) % P;
    const Y1 = (Y0 + 1) % P;

    const u = GradientNoise3D.fade(xf);
    const v = GradientNoise3D.fade(yf);

    const p = this.perm;
    const s = Math.floor(salt) & 255;
    const aa = p[(p[(X0 + s) & 255]! + Y0) & 255]!;
    const ba = p[(p[(X1 + s) & 255]! + Y0) & 255]!;
    const ab = p[(p[(X0 + s) & 255]! + Y1) & 255]!;
    const bb = p[(p[(X1 + s) & 255]! + Y1) & 255]!;

    const n0 = GradientNoise3D.lerp(GradientNoise3D.grad2(aa, xf, yf), GradientNoise3D.grad2(ba, xf - 1, yf), u);
    const n1 = GradientNoise3D.lerp(
      GradientNoise3D.grad2(ab, xf, yf - 1),
      GradientNoise3D.grad2(bb, xf - 1, yf - 1),
      u,
    );
    return GradientNoise3D.lerp(n0, n1, v);
  }

  /**
   * 6-fold symmetric Eisenstein-torus periodic gradient noise in [-1, 1].
   * Exact periodicity across all 6 hex-wrap edges: shifting (u, v, w) by any integer
   * lattice vector yields the bit-identical value.
   */
  private sampleEisenstein(u: number, v: number, w: number, freq: number, zOffset: number): number {
    const P = Math.max(2, Math.round(freq));
    const salt = Math.abs(Math.round(zOffset * 19.7)) & 255;
    const ox = (((zOffset * 3.17) % 1) + 1) % 1;
    const oy = (((zOffset * 5.73) % 1) + 1) % 1;
    const n1 = this.noise2Periodic(u * P + ox, v * P + oy, P, salt);
    const n2 = this.noise2Periodic(v * P + ox, w * P + oy, P, salt);
    const n3 = this.noise2Periodic(w * P + ox, u * P + oy, P, salt);
    return (n1 + n2 + n3) / SQRT3;
  }

  /**
   * Isotropic hex-world noise sample roughly in [-1, 1].
   * Uses 6-way periodic Eisenstein sampling when `topology.hexWrap` is true,
   * and isotropic Euclidean hex-plane sampling on `hex_ice_wall`.
   */
  sampleHex(c: HexCoord, topology: MapTopology, freq: number, zOffset = 0): number {
    if (topology.hexWrap) {
      const { u, v, w } = hexToEisensteinUV(c, topology.hexRadius);
      return this.sampleEisenstein(u, v, w, freq, zOffset);
    }
    const { x, y } = hexToPlane(c, topology);
    return this.noise3(x * freq + zOffset * 7.13, y * freq + zOffset * 3.71, zOffset * 5.29);
  }

  /** Fractal Brownian Motion on a hex world, normalized to [0, 1]. */
  fbmHex(
    c: HexCoord,
    topology: MapTopology,
    freq: number,
    octaves = 4,
    lacunarity = 2.0,
    gain = 0.5,
    zOffset = 0,
  ): number {
    if (topology.hexWrap) {
      const { u, v, w } = hexToEisensteinUV(c, topology.hexRadius);
      return this.fbmEisenstein(u, v, w, freq, octaves, lacunarity, gain, zOffset);
    }
    const { x, y } = hexToPlane(c, topology);
    return this.fbmPlane(x, y, freq, octaves, lacunarity, gain, zOffset);
  }

  private fbmEisenstein(
    u: number,
    v: number,
    w: number,
    freq: number,
    octaves: number,
    lacunarity: number,
    gain: number,
    zOffset: number,
  ): number {
    let sum = 0;
    let amp = 1;
    let maxAmp = 0;
    let f = Math.max(2, Math.round(freq));
    for (let o = 0; o < octaves; o++) {
      sum += this.sampleEisenstein(u, v, w, f, zOffset + o * 1.37) * amp;
      maxAmp += amp;
      f = Math.max(f + 1, Math.round(f * lacunarity));
      amp *= gain;
    }
    return Math.max(0, Math.min(1, 0.5 + 0.5 * (sum / maxAmp) * 1.45));
  }

  private fbmPlane(
    x: number,
    y: number,
    freq: number,
    octaves: number,
    lacunarity: number,
    gain: number,
    zOffset: number,
  ): number {
    let sum = 0;
    let amp = 1;
    let maxAmp = 0;
    let f = freq;
    for (let o = 0; o < octaves; o++) {
      const oz = zOffset + o * 1.37;
      sum += this.noise3(x * f + oz * 7.13, y * f + oz * 3.71, oz * 5.29) * amp;
      maxAmp += amp;
      f *= lacunarity;
      amp *= gain;
    }
    return Math.max(0, Math.min(1, 0.5 + 0.5 * (sum / maxAmp) * 1.45));
  }

  /**
   * Ridged multifractal noise in [0, 1] for tectonic mountain spines on hex worlds.
   */
  ridgedHex(
    c: HexCoord,
    topology: MapTopology,
    freq: number,
    octaves = 4,
    lacunarity = 2.0,
    gain = 0.5,
    zOffset = 0,
  ): number {
    const isWrap = topology.hexWrap;
    const uv = isWrap ? hexToEisensteinUV(c, topology.hexRadius) : null;
    const pt = isWrap ? null : hexToPlane(c, topology);

    let sum = 0;
    let amp = 0.5;
    let weight = 1.0;
    let maxAmp = 0;
    let f = isWrap ? Math.max(2, Math.round(freq)) : freq;
    for (let o = 0; o < octaves; o++) {
      const oz = zOffset + o * 2.11;
      const n = isWrap
        ? this.sampleEisenstein(uv!.u, uv!.v, uv!.w, f, oz)
        : this.noise3(pt!.x * f + oz * 7.13, pt!.y * f + oz * 3.71, oz * 5.29);
      let signal = 1.0 - Math.abs(n);
      signal *= signal;
      signal *= weight;
      weight = Math.max(0, Math.min(1, signal * 1.8));
      sum += signal * amp;
      maxAmp += amp;
      f = isWrap ? Math.max(f + 1, Math.round(f * lacunarity)) : f * lacunarity;
      amp *= gain;
    }
    return Math.max(0, Math.min(1, sum / Math.max(1e-6, maxAmp)));
  }

  /**
   * Domain-warped fBm in [0, 1] for organic coastlines, bays, and peninsulas.
   * Preserves exact 6-way wrap continuity on `hex_wrap`.
   */
  domainWarpedFbmHex(
    c: HexCoord,
    topology: MapTopology,
    freq: number,
    warpStrength = 0.08,
    octaves = 4,
    zOffset = 0,
  ): number {
    if (topology.hexWrap) {
      const { u, v, w } = hexToEisensteinUV(c, topology.hexRadius);
      const warpFreq = Math.max(2, Math.round(freq * 0.75));
      const du = this.sampleEisenstein(u, v, w, warpFreq, zOffset + 11.3) * warpStrength;
      const dv = this.sampleEisenstein(u, v, w, warpFreq, zOffset + 23.7) * warpStrength;
      const wu = u + du;
      const wv = v + dv;
      const ww = -(wu + wv);
      return this.fbmEisenstein(wu, wv, ww, freq, octaves, 2.0, 0.5, zOffset);
    }
    const { x, y } = hexToPlane(c, topology);
    const warpFreq = freq * 0.75;
    const oz1 = zOffset + 11.3;
    const oz2 = zOffset + 23.7;
    const wx = this.noise3(x * warpFreq + oz1 * 7.13, y * warpFreq + oz1 * 3.71, oz1 * 5.29) * warpStrength * 2;
    const wy = this.noise3(x * warpFreq + oz2 * 7.13, y * warpFreq + oz2 * 3.71, oz2 * 5.29) * warpStrength * 2;
    return this.fbmPlane(x + wx, y + wy, freq, octaves, 2.0, 0.5, zOffset);
  }
}

/**
 * Computes the exact quantile threshold `t` such that `fraction` of playable in-hex values
 * are <= `t` (excluding out-of-hex corner cells and, on `hex_ice_wall`, the outer ice ring).
 */
export function quantileInHex(arr: Float64Array, topology: MapTopology, fraction: number): number {
  const { width, height, hexRadius, hexWrap } = topology;
  const playable: number[] = [];
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const c = { col, row };
      if (!isInsideHexWorld(c, topology)) continue;
      if (!hexWrap && hexToPolar(c, topology).hexDist >= hexRadius) continue;
      playable.push(arr[row * width + col]!);
    }
  }
  if (playable.length === 0) return 0.5;
  playable.sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(playable.length - 1, Math.floor(fraction * (playable.length - 1))));
  return playable[idx]!;
}
