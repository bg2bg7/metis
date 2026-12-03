/**
 * Flat-top hex grid topology using odd-q offset storage (col, row) inside a regular
 * radius-R hexagonal world (`(2R + 1) x (2R + 1)` backing grid), with centered axial,
 * hex-polar, and 6-way Eisenstein hex-torus math.
 *
 * Odd-q flat-top hexes give direct North/South movement (N, NE, SE, S, SW, NW)
 * and map 1-to-1 onto Freeciv's Hexemplio flat-top iso-hex sprites (126x64,
 * COL_STEP = 63, ROW_STEP = 64).
 */

export interface HexCoord {
  readonly col: number;
  readonly row: number;
}

export interface AxialCoord {
  readonly q: number;
  readonly r: number;
}

export interface HexPlaneCoord {
  /** Isotropic Euclidean X normalized by hexRadius (roughly [-1, 1]). */
  readonly x: number;
  /** Isotropic Euclidean Y normalized by hexRadius (roughly [-1, 1]). */
  readonly y: number;
}

export interface HexPolarCoord {
  /** Continuous Euclidean distance from world center in hex-step units (neighbor distance = 1). */
  readonly radius: number;
  /** Normalized hex-ring radial distance in [0, 1] (0 at center, 1 at outer hex ring R). */
  readonly normRadius: number;
  /** Continuous angle in [-PI, PI] radians (0 = East, PI/2 = South). */
  readonly angle: number;
  /** Discrete hex-ring distance from world center in [0..hexRadius]. */
  readonly hexDist: number;
}

export interface EisensteinUV {
  /** Lattice coordinate along V0 = (2R+1, -R), periodic mod 1 across all 6 wrap edges. */
  readonly u: number;
  /** Lattice coordinate along V1 = (R, R+1), periodic mod 1 across all 6 wrap edges. */
  readonly v: number;
  /** Third symmetric lattice coordinate w = -(u + v), periodic mod 1. */
  readonly w: number;
}

export interface MapTopology {
  /** Backing grid side length, always `2 * hexRadius + 1`. */
  readonly width: number;
  /** Backing grid side length, always `2 * hexRadius + 1`. */
  readonly height: number;
  /** Playable world is a regular hexagon of radius R centered at odd-q (R, R). */
  readonly hexRadius: number;
  /** True = 6-way Eisenstein hex-torus (`hex_wrap`); false = bounded polar ice wall (`hex_ice_wall`). */
  readonly hexWrap: boolean;
}

const SQRT3_HALF = Math.sqrt(3) / 2;

/** Creates a canonical hex-world MapTopology of radius R (`(2R + 1) x (2R + 1)` backing grid). */
export function createHexTopology(hexRadius: number, hexWrap = true): MapTopology {
  const r = Math.max(1, Math.floor(hexRadius));
  const side = 2 * r + 1;
  return { width: side, height: side, hexRadius: r, hexWrap };
}

/** Exact number of playable hexes in a radius-R regular hexagonal world (`3R^2 + 3R + 1`). */
export function hexWorldTileCount(hexRadius: number): number {
  return 3 * hexRadius * hexRadius + 3 * hexRadius + 1;
}

/** Axial center of a radius-R hexagonal world stored at offset (R, R). */
export function hexWorldCenterAxial(hexRadius: number): AxialCoord {
  return offsetToAxial({ col: hexRadius, row: hexRadius });
}

/**
 * The 6 Eisenstein periodic mirror shift vectors for a regular hexagon of radius R.
 * Fundamental domain area is det([V0, V1]) = 3R^2 + 3R + 1 (exact hex count).
 */
export function getHexWrapShifts(R: number): readonly AxialCoord[] {
  return [
    { q: 2 * R + 1, r: -R },
    { q: R, r: R + 1 },
    { q: -(R + 1), r: 2 * R + 1 },
    { q: -(2 * R + 1), r: R },
    { q: -R, r: -(R + 1) },
    { q: R + 1, r: -(2 * R + 1) },
  ];
}

/** Convert odd-q flat-top offset (col, row) to axial (q, r). */
export function offsetToAxial(c: HexCoord): AxialCoord {
  const q = c.col;
  const r = c.row - ((c.col - (c.col & 1)) >> 1);
  return { q, r };
}

/** Convert axial (q, r) to odd-q flat-top offset (col, row). */
export function axialToOffset(a: AxialCoord): HexCoord {
  const col = a.q;
  const row = a.r + ((a.q - (a.q & 1)) >> 1);
  return { col, row };
}

/** Convert odd-q offset (col, row) to centered axial (q, r) where (0, 0) is the world center (R, R). */
export function offsetToCenteredAxial(c: HexCoord, hexRadius: number): AxialCoord {
  const ax = offsetToAxial(c);
  const center = hexWorldCenterAxial(hexRadius);
  return { q: ax.q - center.q, r: ax.r - center.r };
}

/** Convert centered axial (q, r) back to odd-q offset (col, row). */
export function centeredAxialToOffset(a: AxialCoord, hexRadius: number): HexCoord {
  const center = hexWorldCenterAxial(hexRadius);
  return axialToOffset({ q: a.q + center.q, r: a.r + center.r });
}

/** Convert odd-q offset (col, row) to isotropic Euclidean plane (x, y) normalized by hexRadius. */
export function hexToPlane(c: HexCoord, topology: MapTopology): HexPlaneCoord {
  const R = Math.max(1, topology.hexRadius);
  const ca = offsetToCenteredAxial(c, topology.hexRadius);
  const hx = SQRT3_HALF * ca.q;
  const hy = ca.r + 0.5 * ca.q;
  return { x: hx / R, y: hy / R };
}

/** Convert odd-q offset (col, row) to continuous + discrete hex-polar coordinates relative to world center. */
export function hexToPolar(c: HexCoord, topology: MapTopology): HexPolarCoord {
  const R = Math.max(1, topology.hexRadius);
  const ca = offsetToCenteredAxial(c, topology.hexRadius);
  const hx = SQRT3_HALF * ca.q;
  const hy = ca.r + 0.5 * ca.q;
  const hexDist = (Math.abs(ca.q) + Math.abs(ca.r) + Math.abs(-ca.q - ca.r)) / 2;
  return {
    radius: Math.hypot(hx, hy),
    normRadius: Math.min(1, hexDist / R),
    angle: Math.atan2(hy, hx),
    hexDist,
  };
}

/**
 * Convert odd-q offset (col, row) to exact Eisenstein lattice coordinates `(u, v, w)`
 * in the basis `{V0 = (2R+1, -R), V1 = (R, R+1)}`.
 * Any Eisenstein wrap shift adds an exact integer vector to `(u, v, w)`, so any
 * mod-1 periodic function of `(u, v, w)` is C-infinity seamless across all 6 wrap edges.
 */
export function hexToEisensteinUV(c: HexCoord, hexRadius: number): EisensteinUV {
  const R = Math.max(1, hexRadius);
  const ca = offsetToCenteredAxial(c, R);
  const N = hexWorldTileCount(R);
  const u = ((R + 1) * ca.q - R * ca.r) / N;
  const v = (R * ca.q + (2 * R + 1) * ca.r) / N;
  return { u, v, w: -(u + v) };
}

/** Returns true if `c` lies inside the playable radius-R hexagonal world. */
export function isInsideHexWorld(c: HexCoord, topology: MapTopology): boolean {
  if (c.col < 0 || c.col >= topology.width || c.row < 0 || c.row >= topology.height) return false;
  const R = topology.hexRadius;
  const center = hexWorldCenterAxial(R);
  return axialDistanceRaw(offsetToAxial(c), center) <= R;
}

export function hexKey(c: HexCoord): string {
  return `${c.col},${c.row}`;
}

export function hexEquals(a: HexCoord, b: HexCoord): boolean {
  return a.col === b.col && a.row === b.row;
}

export function hexToIndex(c: HexCoord, topology: MapTopology): number {
  return c.row * topology.width + c.col;
}

export function indexToHex(idx: number, topology: MapTopology): HexCoord {
  const row = Math.floor(idx / topology.width);
  const col = idx % topology.width;
  return { col, row };
}

export function wrapCoord(c: HexCoord, topology: MapTopology): HexCoord | null {
  const R = topology.hexRadius;
  const center = hexWorldCenterAxial(R);
  let ax = offsetToAxial(c);
  let dist = axialDistanceRaw(ax, center);
  if (dist <= R) {
    const off = axialToOffset(ax);
    if (off.col >= 0 && off.col < topology.width && off.row >= 0 && off.row < topology.height) {
      return off;
    }
    return null;
  }
  if (!topology.hexWrap) return null;

  // Iteratively reduce into the fundamental radius-R hexagon via the 6 Eisenstein mirror shifts
  const shifts = getHexWrapShifts(R);
  for (let iter = 0; iter < 8 && dist > R; iter++) {
    let bestAx = ax;
    let bestDist = dist;
    for (const s of shifts) {
      const cand: AxialCoord = { q: ax.q - s.q, r: ax.r - s.r };
      const d = axialDistanceRaw(cand, center);
      if (d < bestDist) {
        bestDist = d;
        bestAx = cand;
      }
    }
    if (bestDist >= dist) break;
    ax = bestAx;
    dist = bestDist;
  }
  if (dist > R) return null;
  const off = axialToOffset(ax);
  return off.col >= 0 && off.col < topology.width && off.row >= 0 && off.row < topology.height ? off : null;
}

function axialDistanceRaw(a: AxialCoord, b: AxialCoord): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  const ds = -dq - dr;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(ds)) / 2;
}

/** Wrap-aware shortest hex distance between two odd-q offset coordinates. */
export function hexDistance(a: HexCoord, b: HexCoord, topology: MapTopology): number {
  const aAx = offsetToAxial(a);
  const bAx = offsetToAxial(b);
  let best = axialDistanceRaw(aAx, bAx);
  if (!topology.hexWrap) return best;
  for (const s of getHexWrapShifts(topology.hexRadius)) {
    const d = axialDistanceRaw(aAx, { q: bAx.q + s.q, r: bAx.r + s.r });
    if (d < best) best = d;
  }
  return best;
}

// Odd-q flat-top neighbor deltas (clockwise from North): even cols vs odd cols
const EVEN_COL_DELTAS: readonly HexCoord[] = [
  { col: 0, row: -1 }, // N
  { col: 1, row: -1 }, // NE
  { col: 1, row: 0 }, // SE
  { col: 0, row: 1 }, // S
  { col: -1, row: 0 }, // SW
  { col: -1, row: -1 }, // NW
];

const ODD_COL_DELTAS: readonly HexCoord[] = [
  { col: 0, row: -1 }, // N
  { col: 1, row: 0 }, // NE
  { col: 1, row: 1 }, // SE
  { col: 0, row: 1 }, // S
  { col: -1, row: 1 }, // SW
  { col: -1, row: 0 }, // NW
];

/** Returns up to 6 valid wrapped neighbor hexes in deterministic clockwise order from North. */
export function hexNeighbors(c: HexCoord, topology: MapTopology): HexCoord[] {
  const deltas = (c.col & 1) === 0 ? EVEN_COL_DELTAS : ODD_COL_DELTAS;
  const result: HexCoord[] = [];
  for (const d of deltas) {
    const wrapped = wrapCoord({ col: c.col + d.col, row: c.row + d.row }, topology);
    if (wrapped !== null) {
      result.push(wrapped);
    }
  }
  return result;
}

/**
 * Returns all unique valid hexes within `radius` steps of `center` (inclusive),
 * ordered outward by ring (center first).
 *
 * For radius = 2 (Metis's hex city radius), returns up to 19 tiles (1 + 6 + 12).
 */
export function hexSpiral(center: HexCoord, radius: number, topology: MapTopology): HexCoord[] {
  const start = wrapCoord(center, topology);
  if (!start) return [];
  if (radius <= 0) return [start];
  if (radius === 1 && topology.hexRadius >= 2) {
    return [start, ...hexNeighbors(start, topology)];
  }

  const visited = new Set<number>();
  const startIdx = hexToIndex(start, topology);
  visited.add(startIdx);

  const result: HexCoord[] = [start];
  let frontier: HexCoord[] = [start];

  for (let dist = 1; dist <= radius; dist++) {
    const nextFrontier: HexCoord[] = [];
    for (const hex of frontier) {
      for (const n of hexNeighbors(hex, topology)) {
        const idx = hexToIndex(n, topology);
        if (!visited.has(idx)) {
          visited.add(idx);
          result.push(n);
          nextFrontier.push(n);
        }
      }
    }
    frontier = nextFrontier;
  }

  return result;
}
