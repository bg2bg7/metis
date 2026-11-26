import { describe, expect, it } from "bun:test";
import {
  Camera,
  HEX_TILE_W,
  hexToWorldCenter,
  worldToHex,
} from "@arete/client-sdl";
import type { MapTopology } from "@arete/shared";

const TOPO: MapTopology = { width: 24, height: 16, wrapX: true, wrapY: false };

describe("Hexemplio iso-hex projection & camera", () => {
  it("round-trips hexToWorldCenter -> worldToHex across even and odd rows", () => {
    for (let row = 0; row < TOPO.height; row++) {
      for (let col = 0; col < TOPO.width; col++) {
        const c = { col, row };
        const center = hexToWorldCenter(c);
        expect(worldToHex(center.x, center.y, TOPO)).toEqual(c);
      }
    }
  });

  it("wraps horizontal world coordinates cleanly across the map seam", () => {
    const mapPixelW = TOPO.width * HEX_TILE_W;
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
});
