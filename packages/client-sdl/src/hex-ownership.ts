import type { PlayerView, TileView } from "@metis/engine";
import { hexToIndex, wrapCoord } from "@metis/shared";

type BorderTile = Pick<TileView, "col" | "row" | "ownerId">;
type BorderView = Pick<PlayerView, "tiles" | "topology">;

/**
 * Exact odd-q flat-top neighbour offsets matching `HEX_VERTS` edges 0..5
 * (N, NE, SE, S, SW, NW).
 */
function neighborCoords(col: number, row: number): readonly [number, number][] {
  const odd = col & 1;
  return [
    [col, row - 1],           // 0: N
    [col + 1, row - 1 + odd], // 1: NE
    [col + 1, row + odd],     // 2: SE
    [col, row + 1],           // 3: S
    [col - 1, row + odd],     // 4: SW
    [col - 1, row - 1 + odd], // 5: NW
  ];
}

/**
 * Returns the polygon edge indices (0..5) of `tile` that sit on the national
 * border: edges whose neighbour is out of bounds or owned by another nation.
 * Unowned tiles return no edges.
 */
export function getTileBorderEdges(tile: BorderTile, view: BorderView): number[] {
  const ownerId = tile.ownerId;
  if (ownerId == null) return [];
  const offsets = neighborCoords(tile.col, tile.row);
  const edges: number[] = [];
  for (let e = 0; e < offsets.length; e++) {
    const [nc, nr] = offsets[e]!;
    const wrapped = wrapCoord({ col: nc, row: nr }, view.topology);
    const nOwner = wrapped ? (view.tiles[hexToIndex(wrapped, view.topology)]?.ownerId ?? null) : null;
    if (nOwner !== ownerId) edges.push(e);
  }
  return edges;
}
