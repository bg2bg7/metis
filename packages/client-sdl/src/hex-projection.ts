import {
  getHexWrapShifts,
  hexNeighbors,
  hexWorldCenterAxial,
  isInsideHexWorld,
  offsetToAxial,
  wrapCoord,
  type HexCoord,
  type MapTopology,
} from "@metis/shared";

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

/**
 * Adjusts `p2` by the shortest periodic wrap shift (cylindrical `wrapX` or 6-way Eisenstein `hexWrap`)
 * so the segment `(p1 -> p2)` takes the shortest path across any wrap boundary instead of
 * stretching across the entire map.
 */
export function unwrapSegmentEnd(
  p1: WorldPoint,
  p2: WorldPoint,
  topology: MapTopology,
): WorldPoint {
  if (topology.hexRadius && topology.hexRadius > 0 && topology.hexWrap) {
    let bestX = p2.x;
    let bestY = p2.y;
    let bestD2 = (p2.x - p1.x) ** 2 + (p2.y - p1.y) ** 2;
    for (const s of getHexWrapPixelShifts(topology.hexRadius)) {
      const cx = p2.x + s.x;
      const cy = p2.y + s.y;
      const d2 = (cx - p1.x) ** 2 + (cy - p1.y) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestX = cx;
        bestY = cy;
      }
    }
    return { x: bestX, y: bestY };
  }
  const mapPixelW = topology.width * HEX_COL_STEP;
  return {
    x: unwrapSegmentEndX(p1.x, p2.x, mapPixelW, topology.wrapX),
    y: p2.y,
  };
}

/** Normalized distance squared to a flat-top hex center (46px half-width, 32px half-height). */
function distSqToHexCenter(wx: number, wy: number, c: HexCoord): number {
  const center = hexToWorldCenter(c);
  const nx = (wx - center.x) / 46;
  const ny = (wy - center.y) / 32;
  return nx * nx + ny * ny;
}

/** Exact linear pixel shift vectors for the 6 periodic Eisenstein mirror copies of a radius-R hex world. */
export function getHexWrapPixelShifts(hexRadius: number): readonly WorldPoint[] {
  return getHexWrapShifts(hexRadius).map((s) => ({
    x: s.q * HEX_COL_STEP,
    y: (s.r + s.q * 0.5) * HEX_ROW_STEP,
  }));
}

/**
 * Converts world pixel coordinates to the nearest valid flat-top odd-q HexCoord,
 * handling odd/even column stagger, horizontal cylindrical X-wrap, and 6-way hex-torus wrap.
 */
export function worldToHex(wx: number, wy: number, topology: MapTopology): HexCoord | null {
  if (topology.hexRadius && topology.hexRadius > 0) {
    const approxCol = Math.round((wx - HEX_TILE_W * 0.5) / HEX_COL_STEP);
    const colParity = ((approxCol % 2) + 2) % 2;
    const approxRow = Math.round((wy - HEX_TILE_H * 0.5) / HEX_ROW_STEP - colParity * 0.5);
    const wrapped = wrapCoord({ col: approxCol, row: approxRow }, topology);
    if (!wrapped) return null;
    const candidates: HexCoord[] = [wrapped, ...hexNeighbors(wrapped, topology)];
    const shifts: readonly WorldPoint[] = topology.hexWrap
      ? [{ x: 0, y: 0 }, ...getHexWrapPixelShifts(topology.hexRadius)]
      : [{ x: 0, y: 0 }];
    let best: HexCoord | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const cand of candidates) {
      for (const sh of shifts) {
        const d = distSqToHexCenter(wx - sh.x, wy - sh.y, cand);
        if (d < bestDist) {
          bestDist = d;
          best = cand;
        }
      }
    }
    return bestDist <= 1.35 && best && isInsideHexWorld(best, topology) ? best : null;
  }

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
    if (topology.hexRadius && topology.hexRadius > 0 && topology.hexWrap) {
      // Wrap camera center back into the fundamental radius-R hexagon across all 6 edges
      const R = topology.hexRadius;
      const centerAx = hexWorldCenterAxial(R);
      const centerPx = hexToWorldCenter({ col: R, row: R });
      const shifts = getHexWrapPixelShifts(R);
      for (let iter = 0; iter < 6; iter++) {
        const cx = this.x + this.viewportW / (2 * this.zoom);
        const cy = this.y + this.viewportH / (2 * this.zoom);
        const approxCol = Math.round((cx - HEX_TILE_W * 0.5) / HEX_COL_STEP);
        const colParity = ((approxCol % 2) + 2) % 2;
        const approxRow = Math.round((cy - HEX_TILE_H * 0.5) / HEX_ROW_STEP - colParity * 0.5);
        const ax = offsetToAxial({ col: approxCol, row: approxRow });
        const dq = ax.q - centerAx.q;
        const dr = ax.r - centerAx.r;
        const dist = (Math.abs(dq) + Math.abs(dr) + Math.abs(-dq - dr)) / 2;
        if (dist <= R) break;
        let bestShift: WorldPoint | null = null;
        let bestD2 = (cx - centerPx.x) ** 2 + (cy - centerPx.y) ** 2;
        for (const s of shifts) {
          const d2 = (cx - s.x - centerPx.x) ** 2 + (cy - s.y - centerPx.y) ** 2;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestShift = s;
          }
        }
        if (!bestShift) break;
        this.x -= bestShift.x;
        this.y -= bestShift.y;
      }
      return;
    }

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
