import { describe, expect, it } from "bun:test";
import {
  axialToOffset,
  hexDistance,
  hexNeighbors,
  hexSpiral,
  isInsideHexWorld,
  offsetToAxial,
  wrapCoord,
  type MapTopology,
} from "@metis/shared";

const TOPO: MapTopology = { width: 20, height: 14, wrapX: true, wrapY: false };

describe("flat-top odd-q hex topology", () => {
  it("round-trips offset <-> axial coordinates", () => {
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 10; c++) {
        const orig = { col: c, row: r };
        expect(axialToOffset(offsetToAxial(orig))).toEqual(orig);
      }
    }
  });

  it("supports direct North and South neighbors on both even and odd columns", () => {
    for (const col of [4, 5]) {
      const center = { col, row: 6 };
      const neighbors = hexNeighbors(center, TOPO);
      expect(neighbors).toHaveLength(6);
      expect(neighbors).toContainEqual({ col, row: 5 }); // Direct North
      expect(neighbors).toContainEqual({ col, row: 7 }); // Direct South
      expect(hexDistance(center, { col, row: 5 }, TOPO)).toBe(1);
      expect(hexDistance(center, { col, row: 7 }, TOPO)).toBe(1);
    }
  });

  it("wraps horizontally across the eastern/western seam", () => {
    const westEdge = { col: 0, row: 4 };
    const eastEdge = { col: 19, row: 4 };
    expect(hexDistance(westEdge, eastEdge, TOPO)).toBe(1);

    const neighbors = hexNeighbors(westEdge, TOPO);
    expect(neighbors).toHaveLength(6);
    expect(neighbors.some((n) => n.col === 19 && n.row === 4)).toBe(true);
  });

  it("clamps at northern and southern poles when wrapY is false", () => {
    const northPole = { col: 5, row: 0 };
    const neighbors = hexNeighbors(northPole, TOPO);
    expect(neighbors.length).toBeLessThan(6);
    expect(neighbors.every((n) => n.row >= 0)).toBe(true);
  });

  it("produces an exact 19-tile 2-ring hex city radius in map interior", () => {
    const center = { col: 10, row: 7 };
    const cityTiles = hexSpiral(center, 2, TOPO);
    expect(cityTiles).toHaveLength(19);
    for (const h of cityTiles) {
      expect(hexDistance(center, h, TOPO)).toBeLessThanOrEqual(2);
    }
  });

  it("supports 6-way Eisenstein hexagonal world wrapping with exact symmetry and 3R^2+3R+1 tiles", () => {
    const R = 5;
    const hexWrapTopo: MapTopology = {
      width: R * 2 + 1,
      height: R * 2 + 1,
      wrapX: false,
      wrapY: false,
      hexRadius: R,
      hexWrap: true,
    };
    const inside: Array<{ col: number; row: number }> = [];
    for (let row = 0; row < hexWrapTopo.height; row++) {
      for (let col = 0; col < hexWrapTopo.width; col++) {
        if (isInsideHexWorld({ col, row }, hexWrapTopo)) inside.push({ col, row });
      }
    }
    expect(inside.length).toBe(3 * R * R + 3 * R + 1);

    for (const h of inside) {
      const nbs = hexNeighbors(h, hexWrapTopo);
      expect(nbs).toHaveLength(6);
      const uniqueKeys = new Set(nbs.map((n) => `${n.col},${n.row}`));
      expect(uniqueKeys.size).toBe(6);
      for (const n of nbs) {
        expect(isInsideHexWorld(n, hexWrapTopo)).toBe(true);
        expect(hexDistance(h, n, hexWrapTopo)).toBe(1);
        expect(hexDistance(n, h, hexWrapTopo)).toBe(1);
        expect(hexNeighbors(n, hexWrapTopo)).toContainEqual(h);
      }
    }
  });

  it("bounds non-wrapping hexagonal worlds (Hex Ice Wall) strictly to radius R", () => {
    const R = 4;
    const hexBoundedTopo: MapTopology = {
      width: R * 2 + 1,
      height: R * 2 + 1,
      wrapX: false,
      wrapY: false,
      hexRadius: R,
      hexWrap: false,
    };
    expect(wrapCoord({ col: 0, row: 0 }, hexBoundedTopo)).toBeNull();
    const rimHex = { col: R, row: 0 };
    expect(isInsideHexWorld(rimHex, hexBoundedTopo)).toBe(true);
    expect(hexNeighbors(rimHex, hexBoundedTopo).length).toBeLessThan(6);
  });
});
