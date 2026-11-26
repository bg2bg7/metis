import type { PlayerView } from "@arete/engine";
import { hexToIndex, NATIONS, type HexCoord, type MapTopology, type TerrainId } from "@arete/shared";
import type { DrawTextFn } from "./city-modal";
import { HEX_COL_STEP, HEX_ROW_STEP, type Camera } from "./hex-projection";
import type { Sdl3Context } from "./sdl3";

export const MINIMAP_W = 224;
export const MINIMAP_H = 148;
export const MINIMAP_HEADER_H = 20;
export const MINIMAP_MARGIN = 10;

export interface MinimapRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly mapX: number;
  readonly mapY: number;
  readonly mapW: number;
  readonly mapH: number;
  readonly hideBtnX: number;
  readonly hideBtnY: number;
  readonly hideBtnW: number;
  readonly hideBtnH: number;
}

export interface MinimapViewportBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export type MinimapHit =
  | { readonly kind: "hide" }
  | { readonly kind: "map"; readonly hex: HexCoord };

const TERRAIN_RGB: Record<TerrainId, [number, number, number]> = {
  inaccessible: [24, 24, 28],
  ocean: [28, 72, 138],
  deep_ocean: [16, 44, 96],
  lake: [42, 108, 175],
  grassland: [84, 152, 68],
  plains: [138, 160, 74],
  desert: [204, 182, 114],
  forest: [44, 102, 48],
  jungle: [34, 92, 56],
  hills: [132, 118, 86],
  mountains: [128, 128, 136],
  swamp: [72, 104, 84],
  tundra: [152, 166, 156],
  glacier: [215, 228, 236],
};

const PLAYER_COLORS: readonly [number, number, number][] = [
  [170, 50, 50], // 0: Barbarians
  [65, 165, 255],
  [235, 85, 85],
  [85, 215, 110],
  [245, 200, 65],
  [195, 115, 245],
  [245, 135, 65],
  [90, 220, 210],
  [245, 120, 185],
];

function playerColor(playerId: number, view?: PlayerView): [number, number, number] {
  if (view && playerId > 0) {
    const p = view.players.find((pl) => pl.id === playerId);
    if (p?.nationId) {
      const c = NATIONS[p.nationId].color;
      return [c[0], c[1], c[2]];
    }
  }
  return PLAYER_COLORS[playerId % PLAYER_COLORS.length] ?? [220, 220, 220];
}

export function getMinimapRect(viewportW: number, viewportH: number, bottomBarH: number): MinimapRect {
  const w = MINIMAP_W;
  const h = MINIMAP_H + MINIMAP_HEADER_H;
  const x = viewportW - w - MINIMAP_MARGIN;
  const y = viewportH - bottomBarH - h - MINIMAP_MARGIN;
  return {
    x,
    y,
    w,
    h,
    mapX: x + 2,
    mapY: y + MINIMAP_HEADER_H,
    mapW: w - 4,
    mapH: MINIMAP_H - 2,
    hideBtnX: x + w - 22,
    hideBtnY: y + 2,
    hideBtnW: 18,
    hideBtnH: 16,
  };
}

export function minimapPixelToHex(
  px: number,
  py: number,
  rect: MinimapRect,
  topology: MapTopology,
): HexCoord | null {
  if (px < rect.mapX || px > rect.mapX + rect.mapW || py < rect.mapY || py > rect.mapY + rect.mapH) {
    return null;
  }
  const u = (px - rect.mapX) / rect.mapW;
  const v = (py - rect.mapY) / rect.mapH;
  const col = Math.max(0, Math.min(topology.width - 1, Math.floor(u * topology.width)));
  const row = Math.max(0, Math.min(topology.height - 1, Math.floor(v * topology.height)));
  return { col, row };
}

/**
 * Computes 1 or 2 camera viewport rectangles in minimap screen coordinates,
 * splitting cleanly across the cylindrical X-wrap seam when `topology.wrapX` is true.
 */
export function computeMinimapViewportBoxes(
  camera: Camera,
  rect: MinimapRect,
  topology: MapTopology,
): MinimapViewportBox[] {
  const worldW = topology.width * HEX_COL_STEP;
  const worldH = (topology.height + 0.5) * HEX_ROW_STEP;
  if (worldW <= 0 || worldH <= 0) return [];

  const viewWorldW = camera.viewportW / camera.zoom;
  const viewWorldH = camera.viewportH / camera.zoom;

  const y0Frac = Math.max(0, Math.min(1, camera.x !== undefined ? camera.y / worldH : 0));
  const y1Frac = Math.max(0, Math.min(1, (camera.y + viewWorldH) / worldH));
  const boxY = rect.mapY + y0Frac * rect.mapH;
  const boxH = Math.max(6, (y1Frac - y0Frac) * rect.mapH);

  const fracW = Math.min(1, viewWorldW / worldW);
  if (!topology.wrapX) {
    const x0Frac = Math.max(0, Math.min(1 - fracW, camera.x / worldW));
    return [
      {
        x: rect.mapX + x0Frac * rect.mapW,
        y: boxY,
        w: Math.max(6, fracW * rect.mapW),
        h: boxH,
      },
    ];
  }

  let startFrac = (camera.x % worldW) / worldW;
  if (startFrac < 0) startFrac += 1;
  const endFrac = startFrac + fracW;

  if (endFrac <= 1) {
    return [
      {
        x: rect.mapX + startFrac * rect.mapW,
        y: boxY,
        w: Math.max(6, fracW * rect.mapW),
        h: boxH,
      },
    ];
  }

  // Split across the right/left seam
  const firstW = (1 - startFrac) * rect.mapW;
  const secondW = (endFrac - 1) * rect.mapW;
  const boxes: MinimapViewportBox[] = [];
  if (firstW >= 1) {
    boxes.push({ x: rect.mapX + startFrac * rect.mapW, y: boxY, w: firstW, h: boxH });
  }
  if (secondW >= 1) {
    boxes.push({ x: rect.mapX, y: boxY, w: secondW, h: boxH });
  }
  return boxes;
}

export class MinimapRenderer {
  private readonly sdl: Sdl3Context;
  lastRect: MinimapRect | null = null;

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
  }

  hitTest(x: number, y: number, topology: MapTopology): MinimapHit | null {
    const r = this.lastRect;
    if (!r) return null;
    if (
      x >= r.hideBtnX &&
      x <= r.hideBtnX + r.hideBtnW &&
      y >= r.hideBtnY &&
      y <= r.hideBtnY + r.hideBtnH
    ) {
      return { kind: "hide" };
    }
    const hex = minimapPixelToHex(x, y, r, topology);
    if (hex) return { kind: "map", hex };
    return null;
  }

  isInside(x: number, y: number): boolean {
    const r = this.lastRect;
    if (!r) return false;
    return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  }

  render(
    view: PlayerView,
    camera: Camera,
    bottomBarH: number,
    drawText: DrawTextFn,
    viewportW?: number,
    viewportH?: number,
  ): void {
    const sdl = this.sdl;
    const rect = getMinimapRect(viewportW ?? camera.viewportW, viewportH ?? camera.viewportH, bottomBarH);
    this.lastRect = rect;

    // Frame & header
    sdl.setDrawColor(16, 21, 31, 240);
    sdl.fillRect(rect.x, rect.y, rect.w, rect.h);
    sdl.setDrawColor(85, 108, 145, 255);
    sdl.drawRect(rect.x, rect.y, rect.w, rect.h);
    drawText("Minimap", rect.x + 8, rect.y + 2, 200, 215, 238);

    // Hide button
    sdl.setDrawColor(46, 56, 74, 255);
    sdl.fillRect(rect.hideBtnX, rect.hideBtnY, rect.hideBtnW, rect.hideBtnH);
    sdl.setDrawColor(125, 145, 180, 255);
    sdl.drawRect(rect.hideBtnX, rect.hideBtnY, rect.hideBtnW, rect.hideBtnH);
    drawText("-", rect.hideBtnX + 5, rect.hideBtnY - 2, 230, 238, 250);

    // Map background (unexplored)
    sdl.setDrawColor(10, 14, 22, 255);
    sdl.fillRect(rect.mapX, rect.mapY, rect.mapW, rect.mapH);

    const { width, height } = view.topology;
    const cellW = rect.mapW / width;
    const cellH = rect.mapH / height;

    // Terrain cells
    for (let row = 0; row < height; row++) {
      const cy = rect.mapY + row * cellH;
      const ch = Math.ceil(cellH);
      for (let col = 0; col < width; col++) {
        const tile = view.tiles[hexToIndex({ col, row }, view.topology)]!;
        if (tile.visibility === "unknown" || !tile.terrain) continue;
        const base = TERRAIN_RGB[tile.terrain] ?? [100, 100, 100];
        let r = base[0];
        let g = base[1];
        let b = base[2];
        if (tile.ownerId != null) {
          const pc = playerColor(tile.ownerId, view);
          r = Math.round(r * 0.72 + pc[0] * 0.28);
          g = Math.round(g * 0.72 + pc[1] * 0.28);
          b = Math.round(b * 0.72 + pc[2] * 0.28);
        }
        if (tile.visibility === "fogged") {
          r = Math.round(r * 0.55);
          g = Math.round(g * 0.55);
          b = Math.round(b * 0.55);
        }
        sdl.setDrawColor(r, g, b, 255);
        sdl.fillRect(rect.mapX + col * cellW, cy, Math.ceil(cellW), ch);
      }
    }

    // Visible units (2x2 dots)
    for (const u of view.units) {
      if (u.transportId != null) continue;
      const pc = playerColor(u.ownerId, view);
      const ux = rect.mapX + (u.col + 0.5) * cellW - 1;
      const uy = rect.mapY + (u.row + 0.5) * cellH - 1;
      sdl.setDrawColor(pc[0], pc[1], pc[2], 255);
      sdl.fillRect(ux, uy, 3, 3);
    }

    // Cities (bright 4x4 squares with dark outline)
    for (const c of view.cities) {
      const pc = playerColor(c.ownerId, view);
      const cx = rect.mapX + (c.col + 0.5) * cellW - 2;
      const cy = rect.mapY + (c.row + 0.5) * cellH - 2;
      sdl.setDrawColor(10, 12, 18, 255);
      sdl.fillRect(cx - 1, cy - 1, 6, 6);
      sdl.setDrawColor(pc[0], pc[1], pc[2], 255);
      sdl.fillRect(cx, cy, 4, 4);
    }

    // Camera viewport box(es) with X-wrap support
    const boxes = computeMinimapViewportBoxes(camera, rect, view.topology);
    sdl.setDrawColor(245, 248, 255, 230);
    for (const box of boxes) {
      sdl.drawRect(box.x, box.y, box.w, box.h);
    }
  }
}
