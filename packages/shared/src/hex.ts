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
  if (!topology.wrapX && !topology.wrapY) {
    return axialDistanceRaw(aAx, offsetToAxial(b));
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
  { col: 0, row: -1 },  // N
  { col: 1, row: -1 },  // NE
  { col: 1, row: 0 },   // SE
  { col: 0, row: 1 },   // S
  { col: -1, row: 0 },  // SW
  { col: -1, row: -1 }, // NW
];

const ODD_COL_DELTAS: readonly HexCoord[] = [
  { col: 0, row: -1 },  // N
  { col: 1, row: 0 },   // NE
  { col: 1, row: 1 },   // SE
  { col: 0, row: 1 },   // S
  { col: -1, row: 1 },  // SW
  { col: -1, row: 0 },  // NW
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
 * For radius = 2 (Arete's hex city radius), returns up to 19 tiles (1 + 6 + 12).
 */
export function hexSpiral(center: HexCoord, radius: number, topology: MapTopology): HexCoord[] {
  const start = wrapCoord(center, topology);
  if (!start) return [];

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
