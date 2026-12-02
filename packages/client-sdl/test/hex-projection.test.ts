import { describe, expect, it } from "bun:test";
import {
  Camera,
  getMinimapRect,
  HEX_COL_STEP,
  HEX_ROW_STEP,
  hexToWorldCenter,
  minimapDisplayToWorldHex,
  minimapPixelToHex,
  minimapWorldToDisplayHex,
  unwrapSegmentEnd,
  unwrapSegmentEndX,
  worldToHex,
} from "@metis/client-sdl";
import { hexNeighbors, type MapTopology } from "@metis/shared";

const TOPO: MapTopology = { width: 24, height: 16, wrapX: true, wrapY: false };

describe("flat-top Hexemplio iso-hex projection & camera", () => {
  it("round-trips hexToWorldCenter -> worldToHex across even and odd columns", () => {
    for (let row = 0; row < TOPO.height; row++) {
      for (let col = 0; col < TOPO.width; col++) {
        const c = { col, row };
        const center = hexToWorldCenter(c);
        expect(worldToHex(center.x, center.y, TOPO)).toEqual(c);
      }
    }
  });

  it("places direct North/South hexes exactly 64px apart and adjacent columns 63px apart", () => {
    const a = hexToWorldCenter({ col: 4, row: 5 });
    const south = hexToWorldCenter({ col: 4, row: 6 });
    const se = hexToWorldCenter({ col: 5, row: 5 });
    expect(south.x - a.x).toBe(0);
    expect(south.y - a.y).toBe(HEX_ROW_STEP);
    expect(se.x - a.x).toBe(HEX_COL_STEP);
    expect(se.y - a.y).toBe(HEX_ROW_STEP * 0.5);
  });

  it("wraps horizontal world coordinates cleanly across the map seam", () => {
    const mapPixelW = TOPO.width * HEX_COL_STEP;
    const edgeCenter = hexToWorldCenter({ col: 0, row: 4 });
    expect(worldToHex(edgeCenter.x + mapPixelW, edgeCenter.y, TOPO)).toEqual({ col: 0, row: 4 });
    expect(worldToHex(edgeCenter.x - mapPixelW, edgeCenter.y, TOPO)).toEqual({ col: 0, row: 4 });
  });

  it("centers camera on a hex and preserves world point under cursor on zoom", () => {
    const cam = new Camera(1280, 800);
    cam.centerOn({ col: 10, row: 8 }, TOPO);
    const before = cam.screenToWorld(640, 400);
    cam.zoomAt(1.5, 640, 400, TOPO);
    const after = cam.screenToWorld(640, 400);
    expect(Math.abs(before.x - after.x)).toBeLessThan(0.01);
    expect(Math.abs(before.y - after.y)).toBeLessThan(0.01);
  });

  it("unwraps path line segments across the cylindrical X-wrap seam without shooting across the map", () => {
    const mapPixelW = TOPO.width * HEX_COL_STEP;
    const eastEdge = hexToWorldCenter({ col: TOPO.width - 1, row: 4 });
    const westEdge = hexToWorldCenter({ col: 0, row: 4 });

    // Stepping East from col (width - 1) to col 0 -> +HEX_COL_STEP
    const unwrappedEast = unwrapSegmentEndX(eastEdge.x, westEdge.x, mapPixelW, true);
    expect(unwrappedEast - eastEdge.x).toBe(HEX_COL_STEP);

    // Stepping West from col 0 to col (width - 1) -> -HEX_COL_STEP
    const unwrappedWest = unwrapSegmentEndX(westEdge.x, eastEdge.x, mapPixelW, true);
    expect(unwrappedWest - westEdge.x).toBe(-HEX_COL_STEP);

    // Without wrapX, returns raw x2 unchanged
    expect(unwrapSegmentEndX(eastEdge.x, westEdge.x, mapPixelW, false)).toBe(westEdge.x);
  });

  it("unwraps path segments cleanly across all 6 Eisenstein hex-wrap edges", () => {
    const R = 6;
    const hexTopo = { width: 2 * R + 1, height: 2 * R + 1, wrapX: false, wrapY: false, hexRadius: R, hexWrap: true };
    // Pick a boundary tile on the northern edge of the radius-R hex world
    const northEdge = { col: R, row: 0 };
    const c1 = hexToWorldCenter(northEdge);
    for (const nb of hexNeighbors(northEdge, hexTopo)) {
      const c2 = hexToWorldCenter(nb);
      const unwrapped = unwrapSegmentEnd(c1, c2, hexTopo);
      // Every adjacent step across any Eisenstein wrap seam must remain ~1 hex step (~64..73px), never shooting across the world
      const stepDist = Math.hypot(unwrapped.x - c1.x, unwrapped.y - c1.y);
      expect(stepDist).toBeGreaterThan(50);
      expect(stepDist).toBeLessThan(85);
    }
  });

  it("recenters the minimap bijectively for both cylindrical wrapX and 6-way hexWrap", () => {
    // 1. Cylindrical wrapX recentering
    const center = { col: 1, row: 4 };
    const rect = getMinimapRect(1280, 720, 48);
    expect(rect.recenterBtnW).toBeGreaterThan(0);
    const disp = minimapWorldToDisplayHex(center, TOPO, center);
    expect(disp.col).toBe(Math.floor(TOPO.width / 2));
    expect(disp.row).toBe(center.row);
    const roundTrip = minimapDisplayToWorldHex(disp, TOPO, center);
    expect(roundTrip).toEqual(center);
    const hitMid = minimapPixelToHex(
      rect.mapX + rect.mapW * 0.5,
      rect.mapY + ((center.row + 0.5) / TOPO.height) * rect.mapH,
      rect,
      TOPO,
      center,
    );
    expect(hitMid?.col).toBe(center.col);

    // 2. 6-way Eisenstein hexWrap recentering
    const R = 5;
    const hexTopo = { width: 2 * R + 1, height: 2 * R + 1, wrapX: false, wrapY: false, hexRadius: R, hexWrap: true };
    const offCenter = { col: R + 3, row: R - 2 };
    const hexDisp = minimapWorldToDisplayHex(offCenter, hexTopo, offCenter);
    expect(hexDisp).toEqual({ col: R, row: R });
    const hexBack = minimapDisplayToWorldHex(hexDisp, hexTopo, offCenter);
    expect(hexBack).toEqual(offCenter);
  });
});
