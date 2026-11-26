import { hexNeighbors, wrapCoord, type HexCoord, type MapTopology } from "@arete/shared";

/**
 * Exact Hexemplio iso-hex sprite geometry from `hexemplio.tilespec`:
 *   normal_tile_width = 126
 *   normal_tile_height = 64
 *   hex_side = 16
 *   rowStep = (64 + 16) / 2 = 40
 */
export const HEX_TILE_W = 126;
export const HEX_TILE_H = 64;
export const HEX_SIDE = 16;
export const HEX_ROW_STEP = (HEX_TILE_H + HEX_SIDE) / 2; // 40

export interface WorldPoint {
  readonly x: number;
  readonly y: number;
}

/** Top-left world pixel of a hex sprite. */
export function hexToWorldTopLeft(c: HexCoord): WorldPoint {
  return {
    x: (c.col + (c.row & 1) * 0.5) * HEX_TILE_W,
    y: c.row * HEX_ROW_STEP,
  };
}

/** Center world pixel of a hex sprite. */
export function hexToWorldCenter(c: HexCoord): WorldPoint {
  const tl = hexToWorldTopLeft(c);
  return {
    x: tl.x + HEX_TILE_W * 0.5,
    y: tl.y + HEX_TILE_H * 0.5,
  };
}

/** Exact point-in-hex test for a pointy-top iso-hex of size 126x64 with vertical side 16. */
function distSqToHexCenter(wx: number, wy: number, c: HexCoord): number {
  const center = hexToWorldCenter(c);
  // Normalize x and y by half-width / half-height so oblique iso-hex edges pick accurately
  const nx = (wx - center.x) / (HEX_TILE_W * 0.5);
  const ny = (wy - center.y) / (HEX_TILE_H * 0.5);
  return nx * nx + ny * ny;
}

/**
 * Converts world pixel coordinates to the nearest valid HexCoord,
 * handling odd/even row stagger and horizontal cylindrical X-wrap.
 */
export function worldToHex(wx: number, wy: number, topology: MapTopology): HexCoord | null {
  const mapPixelW = topology.width * HEX_TILE_W;
  let normX = wx;
  if (topology.wrapX) {
    normX = ((wx % mapPixelW) + mapPixelW) % mapPixelW;
  }

  const approxRow = Math.round((wy - HEX_TILE_H * 0.5) / HEX_ROW_STEP);
  const approxCol = Math.round((normX - HEX_TILE_W * 0.5) / HEX_TILE_W - (approxRow & 1) * 0.5);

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

  // Reject clicks far outside the map vertically
  if (bestDist > 1.25) return null;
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
    const mapPixelW = topology.width * HEX_TILE_W;
    const mapPixelH = topology.height * HEX_ROW_STEP + HEX_TILE_H;
    if (topology.wrapX) {
      this.x = ((this.x % mapPixelW) + mapPixelW) % mapPixelW;
    }
    const minY = -HEX_TILE_H * 2;
    const maxY = Math.max(minY, mapPixelH - this.viewportH / this.zoom + HEX_TILE_H * 2);
    this.y = Math.max(minY, Math.min(maxY, this.y));
  }
}
