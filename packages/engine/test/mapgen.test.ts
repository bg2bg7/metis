import { describe, expect, it } from "bun:test";
import {
  analyzeMap,
  createGameState,
  exportMapPpm,
  type GameConfig,
  hashGameState,
  renderMapAscii,
} from "@metis/engine";
import {
  centeredAxialToOffset,
  createHexTopology,
  getHexWrapShifts,
  hexDistance,
  hexNeighbors,
  hexSpiral,
  hexToIndex,
  hexToPolar,
  MAP_SCRIPT_IDS,
  MAP_SIZE_PRESETS,
  offsetToCenteredAxial,
  RESOURCES,
  type ResourceId,
  SeededRng,
  TERRAINS,
} from "@metis/shared";
import { GradientNoise3D } from "../src/mapgen/noise";

const PLAYERS_4 = [
  { id: 1, name: "Rome", isBot: true },
  { id: 2, name: "Greece", isBot: true },
  { id: 3, name: "Egypt", isBot: true },
  { id: 4, name: "Babylon", isBot: true },
];

function makeConfig(overrides: Partial<GameConfig> = {}): GameConfig {
  return {
    seed: 1337,
    hexRadius: MAP_SIZE_PRESETS.medium.hexRadius,
    turnMode: "wego",
    maxTurns: 100,
    ...overrides,
  };
}

describe("Milestone 9 — Modern 4-Stage Mapgen (Pangaea & Lakes)", () => {
  it("is 100% deterministic for a given seed across both Pangaea and Lakes", () => {
    for (const script of ["pangaea", "lakes"] as const) {
      const cfg = makeConfig({ seed: 2026, mapGen: { script } });
      const s1 = createGameState(cfg, PLAYERS_4);
      const s2 = createGameState(cfg, PLAYERS_4);
      expect(hashGameState(s1)).toBe(hashGameState(s2));
    }
  });

  it("places starting units on valid land hexes separated across the map", () => {
    const state = createGameState(makeConfig({ hexRadius: 12 }), PLAYERS_4.slice(0, 2));
    const p1Units = [...state.units.values()].filter((u) => u.ownerId === 1);
    const p2Units = [...state.units.values()].filter((u) => u.ownerId === 2);

    expect(p1Units.length).toBe(5);
    expect(p2Units.length).toBe(5);
    expect(p1Units.filter((u) => u.type === "settlers").length).toBe(2);
    expect(p1Units.filter((u) => u.type === "workers").length).toBe(1);
    expect(p1Units.filter((u) => u.type === "warriors").length).toBe(2);
    expect(p1Units.filter((u) => u.type === "explorer").length).toBe(0);

    const p1Start = p1Units[0]!;
    const p2Start = p2Units[0]!;
    expect(TERRAINS[state.tiles[hexToIndex(p1Start, state.topology)]!.terrain].canFoundCity).toBe(true);
    expect(TERRAINS[state.tiles[hexToIndex(p2Start, state.topology)]!.terrain].canFoundCity).toBe(true);
    expect(hexDistance(p1Start, p2Start, state.topology)).toBeGreaterThanOrEqual(4);
  });

  it("Pangaea generates a cohesive supercontinent with navigable outer ocean and deep ocean", () => {
    const state = createGameState(
      makeConfig({ seed: 42, mapGen: { script: "pangaea", seaLevel: "normal" } }),
      PLAYERS_4,
    );
    const report = analyzeMap(state);

    expect(report.largestContinentSharePct).toBeGreaterThanOrEqual(80);
    expect(report.landPct).toBeGreaterThanOrEqual(42);
    expect(report.landPct).toBeLessThanOrEqual(62);
    expect(report.oceanPct).toBeGreaterThan(5);
    expect(report.deepOceanPct).toBeGreaterThan(5);
  });

  it("Lakes generates wall-to-wall land with freshwater lakes and no outer ocean ring", () => {
    const lowState = createGameState(makeConfig({ seed: 77, mapGen: { script: "lakes", seaLevel: "low" } }), PLAYERS_4);
    const highState = createGameState(
      makeConfig({ seed: 77, mapGen: { script: "lakes", seaLevel: "high" } }),
      PLAYERS_4,
    );
    const lowReport = analyzeMap(lowState);
    const highReport = analyzeMap(highState);

    expect(lowReport.landPct).toBeGreaterThan(80);
    expect(highReport.landPct).toBeLessThan(lowReport.landPct);
    expect(highReport.lakePct).toBeGreaterThan(5);
    expect(highReport.deepOceanPct).toBe(0);
    // Verify Lakes produces healthy hills, forests (distributed in sculpted groves), and generous resources
    expect(lowReport.terrainCounts.hills).toBeGreaterThanOrEqual(80);
    expect(lowReport.terrainCounts.forest).toBeGreaterThanOrEqual(85);
    expect(lowReport.resourceCount).toBeGreaterThanOrEqual(150);
  });

  it("carves continuous downhill rivers rather than isolated random river tiles", () => {
    const state = createGameState(
      makeConfig({
        seed: 101,
        mapGen: { script: "pangaea", rainfall: "wet", startBalance: "standard" },
      }),
      PLAYERS_4,
    );

    const riverTiles = state.tiles.filter((t) => t.extras.has("river"));
    expect(riverTiles.length).toBeGreaterThanOrEqual(6);

    for (const rt of riverTiles) {
      const neighbors = hexNeighbors(rt, state.topology).map((n) => state.tiles[hexToIndex(n, state.topology)]!);
      const connectedToRiver = neighbors.some((nt) => nt.extras.has("river"));
      expect(connectedToRiver).toBe(true);
    }
  });

  it("responds predictably to Temperature, World Age, Rainfall, and Resource Density presets", () => {
    const cold = analyzeMap(
      createGameState(makeConfig({ seed: 55, mapGen: { script: "lakes", temperature: "cold" } }), PLAYERS_4),
    );
    const hot = analyzeMap(
      createGameState(makeConfig({ seed: 55, mapGen: { script: "lakes", temperature: "hot" } }), PLAYERS_4),
    );
    expect(cold.terrainCounts.tundra + cold.terrainCounts.glacier).toBeGreaterThan(
      hot.terrainCounts.tundra + hot.terrainCounts.glacier,
    );
    expect(hot.terrainCounts.desert + hot.terrainCounts.jungle).toBeGreaterThan(
      cold.terrainCounts.desert + cold.terrainCounts.jungle,
    );

    const young = analyzeMap(
      createGameState(makeConfig({ seed: 55, mapGen: { script: "lakes", worldAge: "young" } }), PLAYERS_4),
    );
    const old = analyzeMap(
      createGameState(makeConfig({ seed: 55, mapGen: { script: "lakes", worldAge: "old" } }), PLAYERS_4),
    );
    expect(young.terrainCounts.mountains + young.terrainCounts.hills).toBeGreaterThan(
      old.terrainCounts.mountains + old.terrainCounts.hills,
    );

    const sparse = analyzeMap(
      createGameState(
        makeConfig({ seed: 55, mapGen: { script: "lakes", resources: "sparse", startBalance: "standard" } }),
        PLAYERS_4,
      ),
    );
    const abundant = analyzeMap(
      createGameState(
        makeConfig({ seed: 55, mapGen: { script: "lakes", resources: "abundant", startBalance: "standard" } }),
        PLAYERS_4,
      ),
    );
    expect(abundant.resourceCount).toBeGreaterThan(sparse.resourceCount);
  });

  it("Start Balance normalizes balanced starts and boosts legendary start yields", () => {
    const stdReport = analyzeMap(
      createGameState(makeConfig({ seed: 88, mapGen: { script: "pangaea", startBalance: "standard" } }), PLAYERS_4),
    );
    const legReport = analyzeMap(
      createGameState(makeConfig({ seed: 88, mapGen: { script: "pangaea", startBalance: "legendary" } }), PLAYERS_4),
    );
    expect(legReport.startScoreMean).toBeGreaterThan(stdReport.startScoreMean);
  });

  it("Inspector produces valid ASCII rendering and P3 PPM image output", () => {
    const state = createGameState(makeConfig({ hexRadius: 10, seed: 7 }), PLAYERS_4.slice(0, 2));
    const side = 10 * 2 + 1;
    const ascii = renderMapAscii(state, { color: false });
    expect(ascii.split("\n").length).toBe(side);
    expect(ascii).toContain("1");
    expect(ascii).toContain("2");

    const ppm = exportMapPpm(state, 2);
    expect(ppm.startsWith(`P3\n${side * 2} ${side * 2}\n255\n`)).toBe(true);
  });

  it("enforces forest blob caps, mountain ranges, non-coastal hills, minimum start food, and cross-seed resource diversity across all 5 scripts", () => {
    const countComponents = (
      state: ReturnType<typeof createGameState>,
      pred: (t: (typeof state.tiles)[number]) => boolean,
    ): number[] => {
      const visited = new Uint8Array(state.tiles.length);
      const sizes: number[] = [];
      for (let i = 0; i < state.tiles.length; i++) {
        if (visited[i] || !pred(state.tiles[i]!)) continue;
        let sz = 0;
        const q = [i];
        visited[i] = 1;
        while (q.length > 0) {
          const cur = q.pop()!;
          sz++;
          for (const n of hexNeighbors(state.tiles[cur]!, state.topology)) {
            const ni = hexToIndex(n, state.topology);
            if (!visited[ni] && pred(state.tiles[ni]!)) {
              visited[ni] = 1;
              q.push(ni);
            }
          }
        }
        sizes.push(sz);
      }
      return sizes;
    };

    for (const script of MAP_SCRIPT_IDS) {
      const state = createGameState(
        makeConfig({ seed: 2026, mapGen: { script, startBalance: "standard" } }),
        PLAYERS_4,
      );

      // 1. No excessively large forest/jungle clusters
      const woodSizes = countComponents(state, (t) => t.terrain === "forest" || t.terrain === "jungle");
      const maxWood = woodSizes.reduce((m, s) => Math.max(m, s), 0);
      expect(maxWood).toBeLessThanOrEqual(12);

      // 2. At least one mountain range (cluster >= 2) exists on every script
      const mtnRanges = countComponents(state, (t) => t.terrain === "mountains").filter((s) => s >= 2);
      expect(mtnRanges.length).toBeGreaterThanOrEqual(1);

      // 3. Every start satisfies minimum food and non-coastal starts have >= 2 hills
      for (const pid of state.playerOrder) {
        const u = [...state.units.values()].find((unit) => unit.ownerId === pid)!;
        const ring = hexSpiral({ col: u.col, row: u.row }, 2, state.topology);
        let foodTiles = 0;
        let totalFood = 0;
        let hills = 0;
        let coastal = false;
        for (const h of ring) {
          const t = state.tiles[hexToIndex(h, state.topology)]!;
          const def = TERRAINS[t.terrain];
          if (t.terrain === "ocean" || t.terrain === "deep_ocean") coastal = true;
          if (t.terrain === "hills") hills++;
          const food = def.baseYield.food + (t.resource ? RESOURCES[t.resource].bonus.food : 0);
          if (food >= 2) foodTiles++;
          totalFood += food;
        }
        expect(foodTiles).toBeGreaterThanOrEqual(5);
        expect(totalFood).toBeGreaterThanOrEqual(24);
        if (!coastal) {
          expect(hills).toBeGreaterThanOrEqual(2);
        }
      }
    }

    // 4. Cross-seed start resource diversity across 8 generated maps
    const seenStartResources = new Set<ResourceId>();
    for (let s = 1; s <= 8; s++) {
      const state = createGameState(
        makeConfig({ seed: 3000 + s * 17, mapGen: { script: "pangaea", startBalance: "standard" } }),
        PLAYERS_4,
      );
      for (const pid of state.playerOrder) {
        const u = [...state.units.values()].find((unit) => unit.ownerId === pid)!;
        for (const h of hexSpiral({ col: u.col, row: u.row }, 2, state.topology)) {
          const r = state.tiles[hexToIndex(h, state.topology)]!.resource;
          if (r) seenStartResources.add(r);
        }
      }
    }
    expect(seenStartResources.size).toBeGreaterThanOrEqual(6);
  });

  it("produces 100% seamless Eisenstein-periodic noise across all 6 hex_wrap boundaries", () => {
    const R = 10;
    const topo = createHexTopology(R, true);
    const noise = new GradientNoise3D(new SeededRng(9001));
    const shifts = getHexWrapShifts(R);
    const sample = { col: R + 3, row: R - 2 };
    const sampleCa = offsetToCenteredAxial(sample, R);

    const baseSample = noise.sampleHex(sample, topo, 4, 1.7);
    const baseFbm = noise.fbmHex(sample, topo, 4, 4, 2.0, 0.5, 2.3);
    const baseWarp = noise.domainWarpedFbmHex(sample, topo, 4, 0.08, 4, 0.5);
    const baseRidge = noise.ridgedHex(sample, topo, 4, 4, 2.0, 0.5, 3.1);

    for (const s of shifts) {
      const shifted = centeredAxialToOffset({ q: sampleCa.q + s.q, r: sampleCa.r + s.r }, R);
      expect(noise.sampleHex(shifted, topo, 4, 1.7)).toBeCloseTo(baseSample, 10);
      expect(noise.fbmHex(shifted, topo, 4, 4, 2.0, 0.5, 2.3)).toBeCloseTo(baseFbm, 10);
      expect(noise.domainWarpedFbmHex(shifted, topo, 4, 0.08, 4, 0.5)).toBeCloseTo(baseWarp, 10);
      expect(noise.ridgedHex(shifted, topo, 4, 4, 2.0, 0.5, 3.1)).toBeCloseTo(baseRidge, 10);
    }
  });

  it("generates radial polar climate and outer impassable ice wall on hex_ice_wall", () => {
    const state = createGameState(
      makeConfig({ seed: 42, hexRadius: 14, mapGen: { script: "lakes", worldShape: "hex_ice_wall" } }),
      PLAYERS_4,
    );
    expect(state.topology.hexWrap).toBe(false);
    let rimInaccessible = 0;
    let rimTotal = 0;
    for (const t of state.tiles) {
      const p = hexToPolar(t, state.topology);
      if (p.hexDist === 14) {
        rimTotal++;
        if (t.terrain === "inaccessible") rimInaccessible++;
      }
    }
    expect(rimTotal).toBeGreaterThan(0);
    expect(rimInaccessible).toBe(rimTotal);
  });

  it("never creates isolated 1-tile rivers on balanced starts and reports healthy city slots & natural Ring-1 yields", () => {
    const state = createGameState(
      makeConfig({
        seed: 42,
        hexRadius: MAP_SIZE_PRESETS.medium.hexRadius,
        mapGen: { script: "pangaea", worldShape: "hex_wrap", startBalance: "balanced" },
      }),
      PLAYERS_4,
    );
    const riverTiles = state.tiles.filter((t) => t.extras.has("river"));
    expect(riverTiles.length).toBeGreaterThanOrEqual(10);
    for (const rt of riverTiles) {
      const hasRiverNeighbor = hexNeighbors(rt, state.topology).some((n) =>
        state.tiles[hexToIndex(n, state.topology)]!.extras.has("river"),
      );
      expect(hasRiverNeighbor).toBe(true);
    }

    const report = analyzeMap(state);
    expect(report.viableCitiesPerPlayer).toBeGreaterThanOrEqual(7);
    expect(report.startNaturalRing1FoodMean).toBeGreaterThanOrEqual(8);
    expect(report.startNaturalRing1ShieldsMean).toBeGreaterThanOrEqual(3);
    expect(report.startFreshwaterPct).toBe(100);
  });
});
