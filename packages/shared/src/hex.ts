/**
 * Hex grid topology using odd-r offset storage (col, row) with axial/cube math
 * and horizontal cylindrical X-wrap.
 *
 * Odd-r offset maps directly to a rectangular map array [row * width + col]
 * and aligns cleanly with Freeciv's Hexemplio iso-hex projection.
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

/** Convert odd-r offset (col, row) to axial (q, r). */
export function offsetToAxial(c: HexCoord): AxialCoord {
  const q = c.col - ((c.row - (c.row & 1)) >> 1);
  return { q, r: c.row };
}

/** Convert axial (q, r) to odd-r offset (col, row). */
export function axialToOffset(a: AxialCoord): HexCoord {
  const col = a.q + ((a.r - (a.r & 1)) >> 1);
  return { col, row: a.r };
}

function axialDistanceRaw(a: AxialCoord, b: AxialCoord): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  const ds = -dq - dr;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(ds)) / 2;
}

/** Wrap-aware shortest hex distance between two offset coordinates. */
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

// Odd-r neighbor deltas: even rows vs odd rows
const EVEN_ROW_DELTAS: readonly HexCoord[] = [
  { col: 1, row: 0 },   // E
  { col: 0, row: -1 },  // NE
  { col: -1, row: -1 }, // NW
  { col: -1, row: 0 },  // W
  { col: -1, row: 1 },  // SW
  { col: 0, row: 1 },   // SE
];

const ODD_ROW_DELTAS: readonly HexCoord[] = [
  { col: 1, row: 0 },   // E
  { col: 1, row: -1 },  // NE
  { col: 0, row: -1 },  // NW
  { col: -1, row: 0 },  // W
  { col: 0, row: 1 },   // SW
  { col: 1, row: 1 },   // SE
];

/** Returns up to 6 valid wrapped neighbor hexes in deterministic clockwise order. */
export function hexNeighbors(c: HexCoord, topology: MapTopology): HexCoord[] {
  const deltas = (c.row & 1) === 0 ? EVEN_ROW_DELTAS : ODD_ROW_DELTAS;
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

/**
 * Projection helpers for Hexemplio-style iso-hex rendering (Milestone 2).
 * `tileWidth` and `tileHeight` match the tilespec's normal_tile_width/height.
 */
export function hexToPixel(
  c: HexCoord,
  tileWidth: number,
  tileHeight: number,
): { x: number; y: number } {
  const x = (c.col + (c.row & 1) * 0.5) * tileWidth;
  const y = c.row * (tileHeight * 0.75);
  return { x, y };
}

export function pixelToHex(
  px: number,
  py: number,
  tileWidth: number,
  tileHeight: number,
): HexCoord {
  const rowApprox = Math.round(py / (tileHeight * 0.75));
  const colApprox = Math.round(px / tileWidth - (rowApprox & 1) * 0.5);
  return { col: colApprox, row: rowApprox };
}
