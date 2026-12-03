import { describe, expect, it } from "bun:test";
import {
  axialToOffset,
  centeredAxialToOffset,
  createHexTopology,
  getHexWrapShifts,
  hexDistance,
  hexNeighbors,
  hexSpiral,
  hexToEisensteinUV,
  hexToPlane,
  hexToPolar,
  hexWorldTileCount,
  isInsideHexWorld,
  offsetToAxial,
  offsetToCenteredAxial,
  wrapCoord,
} from "@metis/shared";

const WRAP_TOPO = createHexTopology(8, true);
const ICE_TOPO = createHexTopology(8, false);

describe("flat-top odd-q hex-only topology", () => {
  it("round-trips offset <-> axial and offset <-> centered axial coordinates", () => {
    const R = WRAP_TOPO.hexRadius;
    for (let r = 0; r < WRAP_TOPO.height; r++) {
      for (let c = 0; c < WRAP_TOPO.width; c++) {
        const orig = { col: c, row: r };
        expect(axialToOffset(offsetToAxial(orig))).toEqual(orig);
        expect(centeredAxialToOffset(offsetToCenteredAxial(orig, R), R)).toEqual(orig);
      }
    }
    expect(offsetToCenteredAxial({ col: R, row: R }, R)).toEqual({ q: 0, r: 0 });
  });

  it("supports direct North and South neighbors on both even and odd columns", () => {
    for (const col of [7, 8]) {
      const center = { col, row: 8 };
      const neighbors = hexNeighbors(center, WRAP_TOPO);
      expect(neighbors).toHaveLength(6);
      expect(neighbors).toContainEqual({ col, row: 7 }); // Direct North
      expect(neighbors).toContainEqual({ col, row: 9 }); // Direct South
      expect(hexDistance(center, { col, row: 7 }, WRAP_TOPO)).toBe(1);
      expect(hexDistance(center, { col, row: 9 }, WRAP_TOPO)).toBe(1);
    }
  });

  it("produces an exact 19-tile 2-ring hex city radius in map interior", () => {
    const center = { col: 8, row: 8 };
    const cityTiles = hexSpiral(center, 2, WRAP_TOPO);
    expect(cityTiles).toHaveLength(19);
    for (const h of cityTiles) {
      expect(hexDistance(center, h, WRAP_TOPO)).toBeLessThanOrEqual(2);
    }
  });

  it("supports 6-way Eisenstein hexagonal world wrapping with exact symmetry and 3R^2+3R+1 tiles", () => {
    const R = 5;
    const hexWrapTopo = createHexTopology(R, true);
    const inside: Array<{ col: number; row: number }> = [];
    for (let row = 0; row < hexWrapTopo.height; row++) {
      for (let col = 0; col < hexWrapTopo.width; col++) {
        if (isInsideHexWorld({ col, row }, hexWrapTopo)) inside.push({ col, row });
      }
    }
    expect(inside.length).toBe(hexWorldTileCount(R));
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
    const hexBoundedTopo = createHexTopology(R, false);
    expect(wrapCoord({ col: 0, row: 0 }, hexBoundedTopo)).toBeNull();
    const rimHex = { col: R, row: 0 };
    expect(isInsideHexWorld(rimHex, hexBoundedTopo)).toBe(true);
    expect(hexNeighbors(rimHex, hexBoundedTopo).length).toBeLessThan(6);
  });

  it("computes accurate hex-polar and isotropic hex-plane coordinates", () => {
    const R = ICE_TOPO.hexRadius;
    const center = { col: R, row: R };
    const pCenter = hexToPolar(center, ICE_TOPO);
    expect(pCenter.radius).toBe(0);
    expect(pCenter.normRadius).toBe(0);
    expect(pCenter.hexDist).toBe(0);
    expect(hexToPlane(center, ICE_TOPO)).toEqual({ x: 0, y: 0 });

    // Every direct neighbor of center has Euclidean radius exactly 1.0 and hexDist 1
    for (const n of hexNeighbors(center, ICE_TOPO)) {
      const p = hexToPolar(n, ICE_TOPO);
      expect(p.hexDist).toBe(1);
      expect(p.radius).toBeCloseTo(1, 10);
      expect(p.normRadius).toBeCloseTo(1 / R, 10);
    }

    // Outer rim hex has hexDist = R and normRadius = 1
    const northRim = { col: R, row: 0 };
    const pRim = hexToPolar(northRim, ICE_TOPO);
    expect(pRim.hexDist).toBe(R);
    expect(pRim.normRadius).toBe(1);
  });

  it("maps Eisenstein wrap shifts to exact integer lattice offsets in (u, v, w)", () => {
    const R = 6;
    const shifts = getHexWrapShifts(R);
    const sample = { col: R + 2, row: R - 1 };
    const baseUv = hexToEisensteinUV(sample, R);
    expect(baseUv.u + baseUv.v + baseUv.w).toBeCloseTo(0, 12);

    const sampleCa = offsetToCenteredAxial(sample, R);
    for (const s of shifts) {
      const shiftedCoord = centeredAxialToOffset({ q: sampleCa.q + s.q, r: sampleCa.r + s.r }, R);
      const shiftedUv = hexToEisensteinUV(shiftedCoord, R);
      const du = shiftedUv.u - baseUv.u;
      const dv = shiftedUv.v - baseUv.v;
      const dw = shiftedUv.w - baseUv.w;
      expect(Math.abs(du - Math.round(du))).toBeLessThan(1e-10);
      expect(Math.abs(dv - Math.round(dv))).toBeLessThan(1e-10);
      expect(Math.abs(dw - Math.round(dw))).toBeLessThan(1e-10);
    }
  });
});
