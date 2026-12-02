import type { SeededRng } from "@metis/shared";

/**
 * Deterministic 3D Perlin-style gradient noise built solely from `SeededRng`.
 * Sampling a cylindrical manifold `(cos(2π·nx)·R, sin(2π·nx)·R, ny·scaleY)` guarantees
 * 100% seamless horizontal wrapping across the X-wrap seam with zero discontinuity.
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

  private static grad(hash: number, x: number, y: number, z: number): number {
    const h = hash & 15;
    const u = h < 8 ? x : y;
    const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
    return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
  }

  /** Returns gradient noise roughly in [-1, 1]. */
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
        GradientNoise3D.lerp(GradientNoise3D.grad(p[AA]!, xf, yf, zf), GradientNoise3D.grad(p[BA]!, xf - 1, yf, zf), u),
        GradientNoise3D.lerp(
          GradientNoise3D.grad(p[AB]!, xf, yf - 1, zf),
          GradientNoise3D.grad(p[BB]!, xf - 1, yf - 1, zf),
          u,
        ),
        v,
      ),
      GradientNoise3D.lerp(
        GradientNoise3D.lerp(
          GradientNoise3D.grad(p[AA + 1]!, xf, yf, zf - 1),
          GradientNoise3D.grad(p[BA + 1]!, xf - 1, yf, zf - 1),
          u,
        ),
        GradientNoise3D.lerp(
          GradientNoise3D.grad(p[AB + 1]!, xf, yf - 1, zf - 1),
          GradientNoise3D.grad(p[BB + 1]!, xf - 1, yf - 1, zf - 1),
          u,
        ),
        v,
      ),
      w,
    );
  }

  /**
   * Samples on a seamless X-wrapping cylinder when `wrapX` is true, or flat 2D plane when false.
   * `nx` and `ny` are normalized coordinates in `[0, 1]`.
   */
  sampleMap(nx: number, ny: number, freqX: number, freqY: number, wrapX: boolean, zOffset = 0): number {
    if (wrapX) {
      const angle = nx * Math.PI * 2;
      const radius = freqX / (Math.PI * 2);
      const cx = Math.cos(angle) * radius;
      const cz = Math.sin(angle) * radius;
      return this.noise3(cx + zOffset * 7.13, ny * freqY + zOffset * 3.71, cz + zOffset * 5.29);
    }
    return this.noise3(nx * freqX + zOffset * 7.13, ny * freqY + zOffset * 3.71, zOffset * 5.29);
  }

  /** Fractal Brownian Motion normalized to roughly [0, 1]. */
  fbm(
    nx: number,
    ny: number,
    freqX: number,
    freqY: number,
    wrapX: boolean,
    octaves = 4,
    lacunarity = 2.0,
    gain = 0.5,
    zOffset = 0,
  ): number {
    let sum = 0;
    let amp = 1;
    let maxAmp = 0;
    let fx = freqX;
    let fy = freqY;
    for (let o = 0; o < octaves; o++) {
      sum += this.sampleMap(nx, ny, fx, fy, wrapX, zOffset + o * 1.37) * amp;
      maxAmp += amp;
      fx *= lacunarity;
      fy *= lacunarity;
      amp *= gain;
    }
    return Math.max(0, Math.min(1, 0.5 + 0.5 * (sum / maxAmp) * 1.45));
  }

  /**
   * Ridged multifractal noise in [0, 1].
   * Sharp crests (1 - |noise|) naturally form tectonic mountain spines and ridges.
   */
  ridged(
    nx: number,
    ny: number,
    freqX: number,
    freqY: number,
    wrapX: boolean,
    octaves = 4,
    lacunarity = 2.1,
    gain = 0.5,
    zOffset = 0,
  ): number {
    let sum = 0;
    let amp = 0.5;
    let weight = 1.0;
    let maxAmp = 0;
    let fx = freqX;
    let fy = freqY;
    for (let o = 0; o < octaves; o++) {
      const n = this.sampleMap(nx, ny, fx, fy, wrapX, zOffset + o * 2.11);
      let signal = 1.0 - Math.abs(n);
      signal *= signal;
      signal *= weight;
      weight = Math.max(0, Math.min(1, signal * 1.8));
      sum += signal * amp;
      maxAmp += amp;
      fx *= lacunarity;
      fy *= lacunarity;
      amp *= gain;
    }
    return Math.max(0, Math.min(1, sum / Math.max(1e-6, maxAmp)));
  }

  /**
   * Domain-warped fBm in [0, 1] for organic coastlines, bays, and peninsulas.
   */
  domainWarpedFbm(
    nx: number,
    ny: number,
    freqX: number,
    freqY: number,
    wrapX: boolean,
    warpStrength = 0.08,
    octaves = 4,
    zOffset = 0,
  ): number {
    const wx = this.sampleMap(nx, ny, freqX * 0.75, freqY * 0.75, wrapX, zOffset + 11.3) * warpStrength;
    const wy = this.sampleMap(nx, ny, freqX * 0.75, freqY * 0.75, wrapX, zOffset + 23.7) * warpStrength;
    const warpedX = wrapX ? (((nx + wx) % 1) + 1) % 1 : Math.max(0, Math.min(1, nx + wx));
    const warpedY = Math.max(0, Math.min(1, ny + wy));
    return this.fbm(warpedX, warpedY, freqX, freqY, wrapX, octaves, 2.0, 0.5, zOffset);
  }
}

/**
 * Computes the exact quantile threshold `t` such that `fraction` of values in `arr` are <= `t`.
 */
export function quantile(arr: Float64Array, fraction: number): number {
  const sorted = Float64Array.from(arr).sort();
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(fraction * (sorted.length - 1))));
  return sorted[idx]!;
}
