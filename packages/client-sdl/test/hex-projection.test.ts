import { describe, expect, it } from "bun:test";
import {
  Camera,
  getHexWrapPixelShifts,
  getMinimapRect,
  HEX_COL_STEP,
  HEX_ROW_STEP,
  hexToWorldCenter,
  minimapDisplayToWorldHex,
  minimapWorldToDisplayHex,
  unwrapSegmentEnd,
  worldToHex,
} from "@metis/client-sdl";
import { createHexTopology, hexNeighbors, isInsideHexWorld } from "@metis/shared";

const TOPO = createHexTopology(8, true);

describe("flat-top Hexemplio iso-hex projection & camera", () => {
  it("round-trips hexToWorldCenter -> worldToHex across all playable hexes", () => {
    for (let row = 0; row < TOPO.height; row++) {
      for (let col = 0; col < TOPO.width; col++) {
        const c = { col, row };
        if (!isInsideHexWorld(c, TOPO)) continue;
        const center = hexToWorldCenter(c);
        expect(worldToHex(center.x, center.y, TOPO)).toEqual(c);
      }
    }
  });

  it("places direct North/South hexes exactly 64px apart and adjacent columns 63px apart", () => {
    const a = hexToWorldCenter({ col: 8, row: 8 });
    const south = hexToWorldCenter({ col: 8, row: 9 });
    const se = hexToWorldCenter({ col: 9, row: 8 });
    expect(south.x - a.x).toBe(0);
    expect(south.y - a.y).toBe(HEX_ROW_STEP);
    expect(se.x - a.x).toBe(HEX_COL_STEP);
    expect(se.y - a.y).toBe(HEX_ROW_STEP * 0.5);
  });

  it("wraps world pixel coordinates cleanly across all 6 Eisenstein hex-wrap shifts", () => {
    const center = { col: TOPO.hexRadius, row: TOPO.hexRadius };
    const px = hexToWorldCenter(center);
    for (const shift of getHexWrapPixelShifts(TOPO.hexRadius)) {
      expect(worldToHex(px.x + shift.x, px.y + shift.y, TOPO)).toEqual(center);
    }
  });

  it("centers camera on a hex and preserves world point under cursor on zoom", () => {
    const cam = new Camera(1280, 800);
    cam.centerOn({ col: 8, row: 8 }, TOPO);
    const before = cam.screenToWorld(640, 400);
    cam.zoomAt(1.5, 640, 400, TOPO);
    const after = cam.screenToWorld(640, 400);
    expect(Math.abs(before.x - after.x)).toBeLessThan(0.01);
    expect(Math.abs(before.y - after.y)).toBeLessThan(0.01);
  });

  it("unwraps path segments cleanly across all 6 Eisenstein hex-wrap edges", () => {
    const R = 6;
    const hexTopo = createHexTopology(R, true);
    const northEdge = { col: R, row: 0 };
    const c1 = hexToWorldCenter(northEdge);
    for (const nb of hexNeighbors(northEdge, hexTopo)) {
      const c2 = hexToWorldCenter(nb);
      const unwrapped = unwrapSegmentEnd(c1, c2, hexTopo);
      const stepDist = Math.hypot(unwrapped.x - c1.x, unwrapped.y - c1.y);
      expect(stepDist).toBeGreaterThan(50);
      expect(stepDist).toBeLessThan(85);
    }
  });

  it("recenters the minimap bijectively for 6-way hexWrap", () => {
    const R = 5;
    const hexTopo = createHexTopology(R, true);
    const rect = getMinimapRect(1280, 720, 48);
    expect(rect.recenterBtnW).toBeGreaterThan(0);
    const offCenter = { col: R + 3, row: R - 2 };
    const hexDisp = minimapWorldToDisplayHex(offCenter, hexTopo, offCenter);
    expect(hexDisp).toEqual({ col: R, row: R });
    const hexBack = minimapDisplayToWorldHex(hexDisp, hexTopo, offCenter);
    expect(hexBack).toEqual(offCenter);
  });
});
