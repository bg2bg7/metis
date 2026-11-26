import { hexNeighbors, wrapCoord, type HexCoord, type MapTopology } from "@arete/shared";

/**
 * Exact flat-top Hexemplio iso-hex sprite geometry measured from `terrain.png`:
 *   Sprite bounds: 126x64
 *   Flat north/south edges at y=0 and y=63 (x = [46..79], width = 34)
 *   Left/right vertices at y=31..32 (x = [17..108], width = 92)
 *   Zero-gap odd-q tiling:
 *     HEX_COL_STEP = 63 (normal_tile_width / 2)
 *     HEX_ROW_STEP = 64 (normal_tile_height)
 */
export const HEX_TILE_W = 126;
export const HEX_TILE_H = 64;
export const HEX_COL_STEP = 63;
export const HEX_ROW_STEP = 64;

export interface WorldPoint {
  readonly x: number;
  readonly y: number;
}

/** Top-left world pixel of a flat-top odd-q Hexemplio sprite. */
export function hexToWorldTopLeft(c: HexCoord): WorldPoint {
  return {
    x: c.col * HEX_COL_STEP,
    y: (c.row + (c.col & 1) * 0.5) * HEX_ROW_STEP,
  };
}

/** Center world pixel of a flat-top odd-q Hexemplio sprite. */
export function hexToWorldCenter(c: HexCoord): WorldPoint {
  const tl = hexToWorldTopLeft(c);
  return {
    x: tl.x + HEX_TILE_W * 0.5,
    y: tl.y + HEX_TILE_H * 0.5,
  };
}

/**
 * Adjusts `x2` by ±`mapPixelW` when `wrapX` is true so the segment `(x1 -> x2)`
 * takes the shortest path across the cylindrical X-wrap seam instead of shooting
 * backwards across the entire map.
 */
export function unwrapSegmentEndX(
  x1: number,
  x2: number,
  mapPixelW: number,
  wrapX: boolean,
): number {
  if (!wrapX || mapPixelW <= 0) return x2;
  let dx = x2 - x1;
  if (dx > mapPixelW * 0.5) dx -= mapPixelW;
  else if (dx < -mapPixelW * 0.5) dx += mapPixelW;
  return x1 + dx;
}

/** Normalized distance squared to a flat-top hex center (46px half-width, 32px half-height). */
function distSqToHexCenter(wx: number, wy: number, c: HexCoord): number {
  const center = hexToWorldCenter(c);
  const nx = (wx - center.x) / 46;
  const ny = (wy - center.y) / 32;
  return nx * nx + ny * ny;
}

/**
 * Converts world pixel coordinates to the nearest valid flat-top odd-q HexCoord,
 * handling odd/even column stagger and horizontal cylindrical X-wrap.
 */
export function worldToHex(wx: number, wy: number, topology: MapTopology): HexCoord | null {
  const mapPixelW = topology.width * HEX_COL_STEP;
  let normX = wx;
  if (topology.wrapX) {
    normX = ((wx % mapPixelW) + mapPixelW) % mapPixelW;
  }

  const approxCol = Math.round((normX - HEX_TILE_W * 0.5) / HEX_COL_STEP);
  const colParity = ((approxCol % 2) + 2) % 2;
  const approxRow = Math.round((wy - HEX_TILE_H * 0.5) / HEX_ROW_STEP - colParity * 0.5);

  const clampedRow = Math.max(0, Math.min(topology.height - 1, approxRow));
  const base = wrapCoord({ col: approxCol, row: clampedRow }, topology);
  if (!base) return null;

  const candidates: HexCoord[] = [base, ...hexNeighbors(base, topology)];
  let best: HexCoord | null = null;
  let bestDist = Number.POSITIVE_INFINITY;

  for (const cand of candidates) {
    const xOffsets = topology.wrapX ? [-mapPixelW, 0, mapPixelW] : [0];
    for (const shift of xOffsets) {
      const d = distSqToHexCenter(normX + shift, wy, cand);
      if (d < bestDist) {
        bestDist = d;
        best = cand;
      }
    }
  }

  if (bestDist > 1.35) return null;
  return best;
}

export class Camera {
  /** World X at the top-left of the viewport. */
  x = 0;
  /** World Y at the top-left of the viewport. */
  y = 0;
  zoom = 1.0;
  viewportW: number;
  viewportH: number;

  constructor(viewportW: number, viewportH: number) {
    this.viewportW = viewportW;
    this.viewportH = viewportH;
  }

  resize(w: number, h: number): void {
    this.viewportW = w;
    this.viewportH = h;
  }

  pan(screenDx: number, screenDy: number, topology: MapTopology): void {
    this.x -= screenDx / this.zoom;
    this.y -= screenDy / this.zoom;
    this.clamp(topology);
  }

  zoomAt(factor: number, screenX: number, screenY: number, topology: MapTopology): void {
    const worldBefore = this.screenToWorld(screenX, screenY);
    this.zoom = Math.max(0.4, Math.min(2.5, this.zoom * factor));
    this.x = worldBefore.x - screenX / this.zoom;
    this.y = worldBefore.y - screenY / this.zoom;
    this.clamp(topology);
  }

  centerOn(coord: HexCoord, topology: MapTopology): void {
    const center = hexToWorldCenter(coord);
    this.x = center.x - this.viewportW / (2 * this.zoom);
    this.y = center.y - this.viewportH / (2 * this.zoom);
    this.clamp(topology);
  }

  screenToWorld(sx: number, sy: number): WorldPoint {
    return {
      x: this.x + sx / this.zoom,
      y: this.y + sy / this.zoom,
    };
  }

  worldToScreen(wx: number, wy: number): WorldPoint {
    return {
      x: (wx - this.x) * this.zoom,
      y: (wy - this.y) * this.zoom,
    };
  }

  clamp(topology: MapTopology): void {
    const mapPixelW = topology.width * HEX_COL_STEP;
    const mapPixelH = topology.height * HEX_ROW_STEP + HEX_TILE_H;
    if (topology.wrapX) {
      this.x = ((this.x % mapPixelW) + mapPixelW) % mapPixelW;
    }
    const minY = -HEX_TILE_H * 2;
    const maxY = Math.max(minY, mapPixelH - this.viewportH / this.zoom + HEX_TILE_H * 2);
    this.y = Math.max(minY, Math.min(maxY, this.y));
  }
}
