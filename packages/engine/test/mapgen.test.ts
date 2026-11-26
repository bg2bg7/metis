import { describe, expect, it } from "bun:test";
import { analyzeMap, createGameState, exportMapPpm, hashGameState, renderMapAscii, type GameConfig } from "@arete/engine";
import { hexDistance, hexNeighbors, hexToIndex, MAP_SIZE_PRESETS, TERRAINS } from "@arete/shared";

const PLAYERS_4 = [
  { id: 1, name: "Rome", isBot: true },
  { id: 2, name: "Greece", isBot: true },
  { id: 3, name: "Egypt", isBot: true },
  { id: 4, name: "Babylon", isBot: true },
];

function makeConfig(overrides: Partial<GameConfig> = {}): GameConfig {
  return {
    seed: 1337,
    width: MAP_SIZE_PRESETS.medium.width,
    height: MAP_SIZE_PRESETS.medium.height,
    wrapX: true,
    wrapY: false,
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
    const state = createGameState(makeConfig({ width: 28, height: 20 }), PLAYERS_4.slice(0, 2));
    const p1Units = [...state.units.values()].filter((u) => u.ownerId === 1);
    const p2Units = [...state.units.values()].filter((u) => u.ownerId === 2);

    expect(p1Units.length).toBe(6);
    expect(p2Units.length).toBe(6);
    expect(p1Units.filter((u) => u.type === "settlers").length).toBe(2);
    expect(p1Units.filter((u) => u.type === "workers").length).toBe(1);
    expect(p1Units.filter((u) => u.type === "warriors").length).toBe(2);
    expect(p1Units.filter((u) => u.type === "explorer").length).toBe(1);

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
    const lowState = createGameState(
      makeConfig({ seed: 77, mapGen: { script: "lakes", seaLevel: "low" } }),
      PLAYERS_4,
    );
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
    // Verify Lakes produces healthy hills, forests, and generous resources
    expect(lowReport.terrainCounts.hills).toBeGreaterThanOrEqual(80);
    expect(lowReport.terrainCounts.forest).toBeGreaterThanOrEqual(120);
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
    const state = createGameState(makeConfig({ width: 24, height: 16, seed: 7 }), PLAYERS_4.slice(0, 2));
    const ascii = renderMapAscii(state, { color: false });
    expect(ascii.split("\n").length).toBe(16);
    expect(ascii).toContain("1");
    expect(ascii).toContain("2");

    const ppm = exportMapPpm(state, 2);
    expect(ppm.startsWith("P3\n48 32\n255\n")).toBe(true);
  });
});
