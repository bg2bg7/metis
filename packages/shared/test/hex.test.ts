import { describe, expect, it } from "bun:test";
import {
  axialToOffset,
  hexDistance,
  hexNeighbors,
  hexSpiral,
  offsetToAxial,
  type MapTopology,
} from "@arete/shared";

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
});
