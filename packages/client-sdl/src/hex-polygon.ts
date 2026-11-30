import { HEX_TILE_H, HEX_TILE_W } from "./hex-projection";
import type { Sdl3Context } from "./sdl3";

/** Exact Hexemplio flat-top hex polygon vertices within a 126x64 sprite. */
export const HEX_VERTS: readonly [number, number][] = [
  [46, 0],
  [79, 0],
  [108, 32],
  [79, 63],
  [46, 63],
  [17, 32],
];

const CENTER_X = HEX_TILE_W * 0.5;
const CENTER_Y = HEX_TILE_H * 0.5;

/** Screen-space endpoints of one polygon spoke, pulled toward the hex centre by `inset`. */
function hexEdgePoints(
  sx: number,
  sy: number,
  scale: number,
  edge: number,
  inset: number,
): [number, number, number, number] {
  const [x1, y1] = HEX_VERTS[edge % 6]!;
  const [x2, y2] = HEX_VERTS[(edge + 1) % 6]!;
  const px1 = sx + x1 * scale;
  const py1 = sy + y1 * scale;
  const px2 = sx + x2 * scale;
  const py2 = sy + y2 * scale;
  if (inset === 0) return [px1, py1, px2, py2];
  const cx = sx + CENTER_X * scale;
  const cy = sy + CENTER_Y * scale;
  return [
    px1 + (cx - px1) * inset,
    py1 + (cy - py1) * inset,
    px2 + (cx - px2) * inset,
    py2 + (cy - py2) * inset,
  ];
}

/**
 * Strokes one spoke of the hex polygon (`edge` 0..5, matching N/NE/SE/S/SW/NW)
 * with the current draw colour. `inset` is a fraction of the way toward the centre.
 */
export function strokeHexEdge(
  sdl: Sdl3Context,
  sx: number,
  sy: number,
  scale: number,
  edge: number,
  inset = 0,
): void {
  const [x1, y1, x2, y2] = hexEdgePoints(sx, sy, scale, edge, inset);
  sdl.drawLine(x1, y1, x2, y2);
}

/** Draws the full 6-edge hex polygon around the sprite top-left `(sx, sy)`. */
export function drawHexOutline(
  sdl: Sdl3Context,
  sx: number,
  sy: number,
  scale: number,
  r: number,
  g: number,
  b: number,
  a = 255,
  inset = 0,
): void {
  sdl.setDrawColor(r, g, b, a);
  for (let e = 0; e < HEX_VERTS.length; e++) {
    strokeHexEdge(sdl, sx, sy, scale, e, inset);
  }
}

/**
 * Scanline-fills the hex polygon. Rows are stepped in device pixels and mapped
 * back to local sprite space so fractional scales leave no gaps.
 */
export function fillHexPolygon(
  sdl: Sdl3Context,
  sx: number,
  sy: number,
  scale: number,
  r: number,
  g: number,
  b: number,
  a = 255,
): void {
  sdl.setDrawColor(r, g, b, a);
  const rows = Math.ceil(HEX_TILE_H * scale);
  for (let i = 0; i < rows; i++) {
    const ly = i / scale;
    let xLeft: number;
    let xRight: number;
    if (ly <= 32) {
      const t = ly / 32;
      xLeft = 46 + (17 - 46) * t;
      xRight = 79 + (108 - 79) * t;
    } else {
      const t = (ly - 32) / 31;
      xLeft = 17 + (46 - 17) * t;
      xRight = 108 + (79 - 108) * t;
    }
    sdl.drawLine(sx + xLeft * scale, sy + i, sx + xRight * scale, sy + i);
  }
}
