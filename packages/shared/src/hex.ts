/**
 * Flat-top hex grid topology using odd-q offset storage (col, row) with axial/cube math
 * and horizontal cylindrical X-wrap.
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

export interface MapTopology {
  readonly width: number;
  readonly height: number;
  readonly wrapX: boolean;
  readonly wrapY: boolean;
  /** If > 0, playable world is a regular hexagon of radius R centered at (R, R) inside a (2R+1)x(2R+1) grid. */
  readonly hexRadius?: number;
  /** If true (with hexRadius > 0), all 6 edges wrap seamlessly into a 6-way Eisenstein hex-torus. */
  readonly hexWrap?: boolean;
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

/** Returns true if `c` lies inside the playable world (always true inside [0..width)x[0..height) for rectangular maps). */
export function isInsideHexWorld(c: HexCoord, topology: MapTopology): boolean {
  if (c.col < 0 || c.col >= topology.width || c.row < 0 || c.row >= topology.height) return false;
  const R = topology.hexRadius;
  if (!R || R <= 0) return true;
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
  if (R && R > 0) {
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

  let { col, row } = c;
  if (topology.wrapY) {
    row = ((row % topology.height) + topology.height) % topology.height;
  } else if (row < 0 || row >= topology.height) {
    return null;
  }

  if (topology.wrapX) {
    col = ((col % topology.width) + topology.width) % topology.width;
  } else if (col < 0 || col >= topology.width) {
    return null;
  }

  return { col, row };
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

  const R = topology.hexRadius;
  if (R && R > 0) {
    let best = axialDistanceRaw(aAx, bAx);
    if (!topology.hexWrap) return best;
    for (const s of getHexWrapShifts(R)) {
      const d = axialDistanceRaw(aAx, { q: bAx.q + s.q, r: bAx.r + s.r });
      if (d < best) best = d;
    }
    return best;
  }

  if (!topology.wrapX && !topology.wrapY) {
    return axialDistanceRaw(aAx, bAx);
  }

  let best = Number.POSITIVE_INFINITY;
  const xShifts = topology.wrapX ? [-topology.width, 0, topology.width] : [0];
  const yShifts = topology.wrapY ? [-topology.height, 0, topology.height] : [0];

  for (const dx of xShifts) {
    for (const dy of yShifts) {
      const shifted: HexCoord = { col: b.col + dx, row: b.row + dy };
      const d = axialDistanceRaw(aAx, offsetToAxial(shifted));
      if (d < best) best = d;
    }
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
  if (radius === 1 && topology.width >= 4 && topology.height >= 4) {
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
