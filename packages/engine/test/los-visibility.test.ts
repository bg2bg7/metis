import { describe, expect, it } from "bun:test";
import { hexToIndex, type TerrainId } from "@arete/shared";
import { createGameState, getTileVisibility, hasLineOfSight, recomputePlayerVision } from "../src/index";

function makeFlatTestState(width = 16, height = 12) {
  const state = createGameState(
    {
      seed: 101,
      width,
      height,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 50,
      barbarians: false,
      goodyHuts: false,
    },
    [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: true },
    ],
  );
  // Flatten entire map to open grassland and clear default units
  for (const t of state.tiles) {
    t.terrain = "grassland";
    t.resource = null;
    t.extras.clear();
  }
  state.units.clear();
  state.cities.clear();
  return state;
}

describe("Terrain Line-of-Sight (LOS) Visibility Blocking", () => {
  it("blocks distance-2 vision behind Forest, Jungle, Hills, and Mountains for flat-ground units while keeping dist-1 visible", () => {
    const blockers: TerrainId[] = ["forest", "jungle", "hills", "mountains"];

    for (const blocker of blockers) {
      const state = makeFlatTestState();
      // Place P1 Explorer (visionRadius=2) at (6, 6) on flat grassland
      state.units.set(1, {
        id: 1,
        ownerId: 1,
        type: "explorer",
        col: 6,
        row: 6,
        hp: 10,
        movesLeft: 3,
        fortified: false,
        veteranLevel: 0,
        actedThisTurn: false,
        homeCityId: null,
        cargoIds: [],
        transportId: null,
        fuelLeft: 0,
        workerTask: null,
        standingOrder: null,
      });

      // Place blocking terrain directly North at (6, 5); target behind it is (6, 4)
      state.tiles[hexToIndex({ col: 6, row: 5 }, state.topology)]!.terrain = blocker;
      // Clear vision completely before recomputing
      state.players.get(1)!.vision.levels.fill(0);
      recomputePlayerVision(state, 1);

      // Distance-1 blocking tile itself MUST be visible
      expect(getTileVisibility(state, 1, hexToIndex({ col: 6, row: 5 }, state.topology))).toBe("visible");
      // Distance-2 tile directly behind blocker MUST NOT be visible
      expect(getTileVisibility(state, 1, hexToIndex({ col: 6, row: 4 }, state.topology))).toBe("unknown");
      // Distance-2 tile in an unblocked direction (South: 6, 8) MUST be visible
      expect(getTileVisibility(state, 1, hexToIndex({ col: 6, row: 8 }, state.topology))).toBe("visible");
    }
  });

  it("allows units standing on a Hill or Mountain to see over blocking terrain", () => {
    for (const elevated of ["hills", "mountains"] as TerrainId[]) {
      const state = makeFlatTestState();
      state.tiles[hexToIndex({ col: 6, row: 6 }, state.topology)]!.terrain = elevated;
      state.tiles[hexToIndex({ col: 6, row: 5 }, state.topology)]!.terrain = "forest";
      state.tiles[hexToIndex({ col: 6, row: 7 }, state.topology)]!.terrain = "mountains";

      state.units.set(1, {
        id: 1,
        ownerId: 1,
        type: "explorer",
        col: 6,
        row: 6,
        hp: 10,
        movesLeft: 3,
        fortified: false,
        veteranLevel: 0,
        actedThisTurn: false,
        homeCityId: null,
        cargoIds: [],
        transportId: null,
        fuelLeft: 0,
        workerTask: null,
        standingOrder: null,
      });

      state.players.get(1)!.vision.levels.fill(0);
      recomputePlayerVision(state, 1);

      // Sees over both Forest (North) and Mountains (South)
      expect(getTileVisibility(state, 1, hexToIndex({ col: 6, row: 4 }, state.topology))).toBe("visible");
      expect(getTileVisibility(state, 1, hexToIndex({ col: 6, row: 8 }, state.topology))).toBe("visible");
    }
  });

  it("allows Air units and Cities to see over blocking terrain", () => {
    const state = makeFlatTestState();
    state.tiles[hexToIndex({ col: 6, row: 5 }, state.topology)]!.terrain = "mountains";

    // Air unit on flat grassland sees over mountain
    state.units.set(1, {
      id: 1,
      ownerId: 1,
      type: "fighter",
      col: 6,
      row: 6,
      hp: 20,
      movesLeft: 30,
      fortified: false,
      veteranLevel: 0,
      actedThisTurn: false,
      homeCityId: null,
      cargoIds: [],
      transportId: null,
      fuelLeft: 1,
      workerTask: null,
      standingOrder: null,
    });
    state.players.get(1)!.vision.levels.fill(0);
    recomputePlayerVision(state, 1);
    expect(getTileVisibility(state, 1, hexToIndex({ col: 6, row: 4 }, state.topology))).toBe("visible");

    // City on flat grassland sees its full 2-ring radius over mountains
    state.units.clear();
    state.cities.set(1, {
      id: 1,
      ownerId: 1,
      name: "Rome",
      col: 6,
      row: 6,
      size: 1,
      foodStock: 0,
      shieldStock: 0,
      culture: 0,
      buildings: new Set(),
      production: { kind: "unit", id: "warriors" },
      buildQueue: [],
      workedTileIndices: [],
      manualWorkers: false,
      specialists: { entertainer: 0, taxman: 0, scientist: 0 },
      governorFocus: "balanced",
      inDisorder: false,
      disorderTurns: 0,
      celebrating: false,
      tradeRoutes: [],
      cultureTargetTileIdx: null,
    });
    state.players.get(1)!.vision.levels.fill(0);
    recomputePlayerVision(state, 1);
    expect(getTileVisibility(state, 1, hexToIndex({ col: 6, row: 4 }, state.topology))).toBe("visible");
  });

  it("handles cylindrical X-wrap seam LOS accurately", () => {
    const state = makeFlatTestState(16, 12);
    // Origin at col=0, row=6; blocker at col=15, row=5 (NW across seam); target at col=14, row=5
    state.tiles[hexToIndex({ col: 15, row: 5 }, state.topology)]!.terrain = "hills";
    expect(hasLineOfSight({ col: 0, row: 6 }, { col: 15, row: 5 }, state.tiles, state.topology, false)).toBe(true);
    expect(hasLineOfSight({ col: 0, row: 6 }, { col: 14, row: 5 }, state.tiles, state.topology, false)).toBe(false);
    expect(hasLineOfSight({ col: 0, row: 6 }, { col: 14, row: 5 }, state.tiles, state.topology, true)).toBe(true);
  });
});
