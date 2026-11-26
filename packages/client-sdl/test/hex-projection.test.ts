import { describe, expect, it } from "bun:test";
import {
  Camera,
  HEX_COL_STEP,
  HEX_ROW_STEP,
  hexToWorldCenter,
  unwrapSegmentEndX,
  worldToHex,
} from "@arete/client-sdl";
import type { MapTopology } from "@arete/shared";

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
});
